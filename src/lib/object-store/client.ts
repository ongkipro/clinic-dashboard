// A minimal S3-compatible client (HYG-AUDIT-53, ARCH-9): PUT / GET / HEAD / DELETE of one object and one ListObjectsV2 page
// (HYG-AUDIT-78, the orphan GC) with SigV4 (sigv4.ts) over
// fetch. Path-style addressing (Biznet Gio NEO Object Storage, MinIO) or virtual-host (R2, AWS) from configuration. Every
// request has a timeout; GET, HEAD and DELETE retry on a network error, 429 or 5xx; a PUT is sent once (its caller retries the
// whole command under its idempotency key). Errors name the operation and HTTP status only: never the key, a credential or a
// response body.
import { createHash } from "node:crypto";
import type { ObjectStoreConfig } from "./config";
import { sha256Hex, sign, uriEncode } from "./sigv4";

export class ObjectStoreError extends Error {
  override name = "ObjectStoreError"; // a job logs only the error's name
  constructor(readonly op: string, readonly status: number | null) {
    super(`object store ${op} failed${status === null ? " (network or timeout)" : ` (HTTP ${status})`}`);
  }
}

export type ObjectStore = {
  // `createOnly`: refused (412) when the key exists.
  put(key: string, body: Buffer, contentType?: string, opts?: { createOnly?: boolean }): Promise<void>;
  get(key: string, maxBytes?: number): Promise<Buffer | null>; // null: no such object; larger than maxBytes: refused unread
  head(key: string): Promise<{ size: number } | null>;
  // `timeoutMs` / `attempts`: a caller with its own time budget (the expiry purge) shortens the call and turns off retries.
  delete(key: string, opts?: { timeoutMs?: number; attempts?: number }): Promise<void>;
  // One ListObjectsV2 page of keys under `prefix` (lexicographic order); `next` is the continuation token, null on the last page.
  list(prefix: string, opts?: { token?: string | null; maxKeys?: number; timeoutMs?: number; attempts?: number }): Promise<ListPage>;
};
export type ListPage = { objects: { key: string; lastModified: Date }[]; next: string | null };

// ListObjectsV2 response (AWS S3 API reference): ListBucketResult with Contents/Key, Contents/LastModified, IsTruncated and
// NextContinuationToken. Parsed with regular expressions (no XML dependency): only those elements are read; anything malformed
// (a truncated page without a token, an unparsable date) throws, so the caller never acts on a half-read page.
const XML_ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
  e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : XML_ENTITY[e.toLowerCase()]);
const tag = (xml: string, name: string) => {
  const m = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return m ? unxml(m[1]) : null;
};
export function parseListObjectsV2(xml: string): ListPage {
  if (!/<ListBucketResult[\s>]/.test(xml)) throw new ObjectStoreError("list_parse", null);
  const objects: ListPage["objects"] = [];
  for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const key = tag(m[1], "Key");
    const lastModified = new Date(tag(m[1], "LastModified") ?? "");
    if (key === null || Number.isNaN(lastModified.getTime())) throw new ObjectStoreError("list_parse", null);
    objects.push({ key, lastModified });
  }
  const truncated = tag(xml, "IsTruncated") === "true";
  const next = truncated ? tag(xml, "NextContinuationToken") : null;
  if (truncated && !next) throw new ObjectStoreError("list_parse", null);
  return { objects, next };
}
const LIST_MAX_BYTES = 8 * 1024 * 1024; // a 1000-key page is well under 1 MiB

// lazy: interactive reads (photo route, export download) hold a pooled DB connection in their tenant transaction while they fetch:
// worst case 3 × 30 s plus backoff per GET. Ceiling: a slow bucket can exhaust the app pool. Upgrade = a shorter timeout for the
// interactive paths, or fetch after commit where the authorisation allows it.
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;
const EMPTY = sha256Hex("");
const KEY = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/;
const PREFIX = /^([A-Za-z0-9_.-]+\/)+$/; // a list prefix: whole path segments, ending in "/"

export function createObjectStore(cfg: ObjectStoreConfig, opts: { now?: () => Date; timeoutMs?: number } = {}): ObjectStore {
  const creds = { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey };
  // `key` null: the bucket itself (ListObjectsV2), with the query given already RFC 3986-encoded so the sent query and the signed
  // canonical query (sigv4.ts re-encodes the decoded pairs) are the same bytes.
  const urlOf = (key: string | null, query: [string, string][] = []) => {
    if (key !== null && (!KEY.test(key) || key.split("/").some((s) => s === "." || s === ".."))) throw new ObjectStoreError("key", null);
    const path = key === null ? "" : key.split("/").map(uriEncode).join("/");
    const u = new URL(cfg.endpoint.origin);
    if (cfg.pathStyle) u.pathname = key === null ? `/${cfg.bucket}` : `/${cfg.bucket}/${path}`;
    else {
      u.hostname = `${cfg.bucket}.${u.hostname}`;
      u.pathname = `/${path}`;
    }
    u.search = query.map(([k, v]) => `${uriEncode(k)}=${uriEncode(v)}`).join("&");
    return u;
  };

  async function send(op: string, method: string, url: URL, body?: Buffer, extra: Record<string, string> = {}, call: { timeoutMs?: number; attempts?: number } = {}): Promise<Response | null> {
    const payloadHash = body ? sha256Hex(body) : EMPTY;
    const tries = method === "PUT" ? 1 : Math.max(1, call.attempts ?? ATTEMPTS);
    for (let n = 1; ; n++) {
      let status: number | null = null;
      try {
        const headers = sign({ method, url, region: cfg.region, headers: { ...extra, "x-amz-content-sha256": payloadHash }, payloadHash, date: (opts.now ?? (() => new Date()))() }, creds);
        delete headers.host; // fetch sets it from the URL (forbidden request header)
        const res = await fetch(url, { method, headers, body: body ? new Uint8Array(body) : undefined, signal: AbortSignal.timeout(call.timeoutMs ?? opts.timeoutMs ?? TIMEOUT_MS), redirect: "error" });
        if (res.ok) return res;
        await res.body?.cancel();
        if (res.status === 404 && method !== "PUT") return null;
        status = res.status;
        if (status !== 429 && status < 500) throw new ObjectStoreError(op, status);
      } catch (e) {
        if (e instanceof ObjectStoreError && e.status !== null) throw e;
      }
      if (n >= tries) throw new ObjectStoreError(op, status);
      await new Promise((r) => setTimeout(r, 200 * 2 ** (n - 1)));
    }
  }

  return {
    async put(key, body, contentType = "application/octet-stream", { createOnly = false } = {}) {
      // Content-MD5 lets the provider refuse a body damaged in transit; the signed x-amz-content-sha256 binds the body to the signature.
      const res = await send("put", "PUT", urlOf(key), body, {
        "content-type": contentType,
        "content-md5": createHash("md5").update(body).digest("base64"),
        ...(createOnly ? { "if-none-match": "*" } : {}),
      });
      await res?.body?.cancel();
    },
    async get(key, maxBytes = Number.MAX_SAFE_INTEGER) {
      const res = await send("get", "GET", urlOf(key));
      if (!res) return null;
      if (Number(res.headers.get("content-length") ?? "0") > maxBytes) {
        await res.body?.cancel();
        throw new ObjectStoreError("get_too_large", res.status);
      }
      const b = Buffer.from(await res.arrayBuffer());
      if (b.length > maxBytes) throw new ObjectStoreError("get_too_large", res.status);
      return b;
    },
    async head(key) {
      const res = await send("head", "HEAD", urlOf(key));
      return res ? { size: Number(res.headers.get("content-length") ?? "0") } : null;
    },
    async delete(key, call) {
      const res = await send("delete", "DELETE", urlOf(key), undefined, {}, call);
      await res?.body?.cancel();
    },
    async list(prefix, call = {}) {
      if (!PREFIX.test(prefix) || prefix.split("/").some((s) => s === "." || s === "..")) throw new ObjectStoreError("key", null);
      const q: [string, string][] = [["list-type", "2"], ["max-keys", String(Math.max(1, Math.min(call.maxKeys ?? 1000, 1000)))], ["prefix", prefix]];
      if (call.token) q.push(["continuation-token", call.token]);
      const res = await send("list", "GET", urlOf(null, q), undefined, {}, call);
      if (!res) throw new ObjectStoreError("list", 404); // no such bucket: never read as "empty"
      if (Number(res.headers.get("content-length") ?? "0") > LIST_MAX_BYTES) {
        await res.body?.cancel();
        throw new ObjectStoreError("list_too_large", res.status);
      }
      const xml = await res.text();
      if (xml.length > LIST_MAX_BYTES) throw new ObjectStoreError("list_too_large", res.status);
      return parseListObjectsV2(xml);
    },
  };
}
