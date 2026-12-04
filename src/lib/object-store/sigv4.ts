// AWS Signature Version 4 (header form) for S3-compatible object stores (HYG-AUDIT-53, ARCH-9): node:crypto only, no SDK
// (native-first). Checked against the AWS published test vectors (tests/object-store/sigv4.test.ts). The secret never leaves
// this function: it is not logged, not put in an error and not returned.
import { createHash, createHmac } from "node:crypto";

export type Credentials = { accessKeyId: string; secretAccessKey: string };
export type SignInput = {
  method: string;
  url: URL;
  region: string;
  service?: string;
  headers: Record<string, string>; // names any case; `host` is added from the URL
  payloadHash: string; // hex sha256 of the body (the empty-body hash for GET/HEAD/DELETE)
  date: Date;
};

export const sha256Hex = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const hmac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s, "utf8").digest();
// RFC 3986 unreserved characters stay; everything else is %XX (upper case), as SigV4 requires.
export const uriEncode = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const amzDate = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// Returns the headers to send: the caller's, plus host, x-amz-date and authorization. The URL path must already be
// encoded once (S3 does not double-encode); the query is canonicalised here.
export function sign(i: SignInput, c: Credentials): Record<string, string> {
  const service = i.service ?? "s3";
  const stamp = amzDate(i.date);
  const day = stamp.slice(0, 8);
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.headers)) h[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  h.host = i.url.host;
  h["x-amz-date"] = stamp;
  const names = Object.keys(h).sort();
  const query = [...i.url.searchParams.entries()]
    .map(([k, v]) => [uriEncode(k), uriEncode(v)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  const canonical = [i.method, i.url.pathname || "/", query, names.map((n) => `${n}:${h[n]}\n`).join(""), names.join(";"), i.payloadHash].join("\n");
  const scope = `${day}/${i.region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", stamp, scope, sha256Hex(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${c.secretAccessKey}`, day), i.region), service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign, "utf8").digest("hex");
  return { ...h, authorization: `AWS4-HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}
