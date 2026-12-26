// The body of a request that anybody can send, read up to `max` bytes: counted while it arrives, because the length header may be missing.
// Null: longer than that. The answer reads like the request itself (json, text, formData).
export const FORM_MAX = 32 * 1024; // a public form without files, or a short JSON

export async function limitedBody(request: Request, max: number): Promise<Response | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null;
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const part of request.body ?? []) {
      if ((size += part.byteLength) > max) return null; // leaving the loop cancels the rest
      parts.push(part);
    }
  } catch {
    parts.length = 0; // the sender went away: never half a form; the caller refuses an empty one
  }
  return new Response(Buffer.concat(parts), { headers: { "content-type": request.headers.get("content-type") ?? "" } });
}
