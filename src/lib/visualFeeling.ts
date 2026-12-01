import { providerFailure, retryDelay } from "./providerFailure";
import type { VisualKind } from "./types";

type FeelingResponse = {
  status?: string;
  output_text?: string;
  output?: Array<{ content?: Array<{ type?: string; text?: string }> }>;
};

function parseFeeling(body: FeelingResponse, source: string): string {
  const content = body.output_text ?? body.output?.flatMap(item => item.content ?? [])
    .filter(part => part.type === "output_text").map(part => part.text).join("");
  if (!content || (body.status && body.status !== "completed")) {
    throw new Error("Feeling extraction returned no completed reading.");
  }
  let result: { feeling?: unknown } | null;
  try {
    result = JSON.parse(content);
  } catch {
    throw new Error("Feeling extraction returned invalid JSON.");
  }
  const feeling = typeof result?.feeling === "string" ? result.feeling.replace(/\s+/gu, " ").trim() : "";
  const normalizedSource = source.replace(/\s+/gu, " ").trim().toLowerCase();
  if (!feeling || feeling.split(" ").length > 60 || normalizedSource.includes(feeling.toLowerCase()) ||
      (normalizedSource.length >= 20 && feeling.toLowerCase().includes(normalizedSource))) {
    throw new Error("Feeling extraction returned an empty, overlong or copied reading.");
  }
  return feeling;
}

export async function readVisualFeeling(apiKey: string, kind: VisualKind, source: string): Promise<string> {
  const focus = kind === "poem"
    ? "Attend to how the rhythm and pauses change what the reader feels from the opening to the last line."
    : "Attend to how the feeling inside the dream shifts and what lingers on waking.";
  const payload = JSON.stringify({
    model: process.env.OPENAI_VISUAL_BRIEF_MODEL || process.env.OPENAI_MODEL || "gpt-4.1-mini",
    instructions: [
      `Read the complete Turkish ${kind} in the input as a literary work. ${focus}`,
      "Describe its particular felt experience in one or two short English sentences, up to 60 words. Stay with the feeling even if it holds steady.",
      "Leave out quotations, plot, objects, settings, images, colors, and art direction."
    ].join(" "),
    input: source,
    max_output_tokens: 200,
    text: {
      format: {
        type: "json_schema",
        name: "visual_feeling",
        strict: true,
        schema: {
          type: "object",
          properties: { feeling: { type: "string" } },
          required: ["feeling"],
          additionalProperties: false
        }
      }
    }
  });

  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: payload
    });
    const body = await response.json();
    if (response.ok) return parseFeeling(body, source);
    const failure = providerFailure(response.status, body);
    const delay = retryDelay(response, failure, attempt);
    if (delay === null) throw new Error(`Feeling extraction HTTP ${response.status} (${failure}).`);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  throw new Error("Feeling extraction ended without a reading.");
}
