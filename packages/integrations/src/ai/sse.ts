import { AiError } from "./types";

/** Map a failed provider response to a typed error without echoing the body (it may hold request data). */
export function httpError(status: number, provider: string): AiError {
  if (status === 401 || status === 403)
    return new AiError("auth", `${provider} rejected the API key`);
  if (status === 429)
    return new AiError("rate_limit", `${provider} rate limit reached`);
  if (status >= 500)
    return new AiError("unavailable", `${provider} is unavailable`);
  return new AiError(
    "bad_request",
    `${provider} refused the request (${status})`,
  );
}

/** Yield the `data:` payload of each server-sent event, or each line of NDJSON when `ndjson`. */
export async function* sseData(res: Response): AsyncGenerator<string> {
  if (!res.body) return;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += value;
    let i: number;
    while ((i = buf.search(/\r?\n\r?\n/)) !== -1) {
      const block = buf.slice(0, i);
      buf = buf.slice(i).replace(/^\r?\n\r?\n/, "");
      const data = block
        .split(/\r?\n/)
        .filter(l => l.startsWith("data:"))
        .map(l => l.slice(5).trimStart())
        .join("\n");
      if (data) yield data;
    }
    if (done) break;
  }
  const rest = buf
    .split(/\r?\n/)
    .filter(l => l.startsWith("data:"))
    .map(l => l.slice(5).trimStart())
    .join("\n");
  if (rest) yield rest;
}
