import { providerFailure, retryDelay } from "./providerFailure";

export type CreativeJsonRequest = {
  name: string;
  schema: Record<string, unknown>;
  input: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
};

function objectPayload(text: string): Record<string, unknown> | null {
  try {
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
    const parsed: unknown = JSON.parse(cleaned);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** A bounded transport. Invalid/incomplete JSON is never published as a poem. */
export async function requestCreativeJson(request: CreativeJsonRequest): Promise<{
  payload: Record<string, unknown> | null;
  error: string | null;
}> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) return { payload: null, error: "OPENAI_API_KEY is not set" };
  let lastError = "OpenAI text request failed";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        signal: AbortSignal.timeout(35_000),
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
        body: JSON.stringify({
          model: request.model,
          input: request.input,
          temperature: request.temperature,
          max_output_tokens: request.maxOutputTokens,
          text: { format: { type: "json_schema", name: request.name, strict: true, schema: request.schema } }
        })
      });
      // Body-read failures are transport failures too, even after HTTP 200.
      const bodyText = await response.text();
      let data: { status?: string; output_text?: unknown; output?: Array<{ content?: Array<{ text?: unknown }> }> } | null = null;
      try { data = JSON.parse(bodyText); } catch { /* A provider error may not be JSON. */ }
      if (!response.ok) {
        const failure = providerFailure(response.status, data);
        lastError = "OpenAI returned " + response.status + " (" + failure + ")";
        const delay = retryDelay(response, failure, attempt);
        if (delay === null) return { payload: null, error: lastError };
        await new Promise((resolve) => setTimeout(resolve, delay));
        continue;
      }
      if (!data || (data.status && data.status !== "completed")) {
        return { payload: null, error: "OpenAI response was incomplete or invalid JSON" };
      }
      const output = typeof data.output_text === "string" ? data.output_text : (data.output ?? [])
        .flatMap((item) => item.content ?? [])
        .map((content) => content.text)
        .filter((text): text is string => typeof text === "string")
        .join("\n");
      const payload = objectPayload(output);
      return { payload, error: payload ? null : "OpenAI response had no valid JSON object" };
    } catch (error) {
      lastError = error instanceof Error ? error.message : "OpenAI text transport failed";
      if (attempt < 3) await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
    }
  }
  return { payload: null, error: lastError };
}
