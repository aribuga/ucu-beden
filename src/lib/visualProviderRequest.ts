import { providerFailure, retryDelay } from "./providerFailure";

/** Retry transient transport failures and non-JSON 5xx responses as well as rate limits. */
export async function requestVisualJson<T>(url: string, init: RequestInit, label: string, timeoutMs: number): Promise<T> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      if (attempt === 3) throw new Error(`${label} transport failed after 3 attempts: ${error instanceof Error ? error.message : String(error)}`);
      await new Promise(resolve => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
      continue;
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch (error) {
      // Headers may arrive successfully before the body stream disconnects or times out.
      // Invalid JSON in a completed 2xx response is a payload error, not a transport retry.
      if (!(error instanceof SyntaxError)) {
        if (attempt === 3) throw new Error(`${label} response body failed after 3 attempts.`);
        await new Promise(resolve => setTimeout(resolve, 500 * 2 ** (attempt - 1)));
        continue;
      }
    }
    if (response.ok) {
      if (!body) throw new Error(`${label} returned invalid JSON.`);
      return body as T;
    }
    const failure = providerFailure(response.status, body);
    const delay = retryDelay(response, failure, attempt);
    if (delay === null) throw new Error(`${label} HTTP ${response.status} (${failure}).`);
    await new Promise(resolve => setTimeout(resolve, delay));
  }
  throw new Error(`${label} ended without a response.`);
}
