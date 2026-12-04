// A minimal S3-compatible client (HYG-AUDIT-53, ARCH-9): PUT / GET / HEAD / DELETE of one object with SigV4 (sigv4.ts) over
// fetch. Path-style addressing (Biznet Gio NEO Object Storage, MinIO) or virtual-host (R2, AWS) from configuration. Every
// request has a timeout; GET, HEAD and DELETE retry on a network error, 429 or 5xx; a PUT is sent once (its caller retries the
// whole command under its idempotency key). Errors name the operation and HTTP status only: never the key, a credential or a
// response body.
import { createHash } from "node:crypto";
import type { ObjectStoreConfig } from "./config";
import { sha256Hex, sign, uriEncode } from "./sigv4";

export class ObjectStoreError extends Error {
  constructor(readonly op: string, readonly status: number | null) {
    super(`object store ${op} failed${status === null ? " (network or timeout)" : ` (HTTP ${status})`}`);
  }
}

export type ObjectStore = {
  put(key: string, body: Buffer, contentType?: string): Promise<void>;
  get(key: string, maxBytes?: number): Promise<Buffer | null>; // null: no such object; larger than maxBytes: refused unread
  head(key: string): Promise<{ size: number } | null>;
  // `timeoutMs` / `attempts`: a caller with its own time budget (the expiry purge) shortens the call and turns off retries.
  delete(key: string, opts?: { timeoutMs?: number; attempts?: number }): Promise<void>;
};

// lazy: interactive reads (photo route, export download) hold a pooled DB connection in their tenant transaction while they fetch:
// worst case 3 × 30 s plus backoff per GET. Ceiling: a slow bucket can exhaust the app pool. Upgrade = a shorter timeout for the
// interactive paths, or fetch after commit where the authorisation allows it.
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 3;
const EMPTY = sha256Hex("");
const KEY = /^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/;

export function createObjectStore(cfg: ObjectStoreConfig, opts: { now?: () => Date; timeoutMs?: number } = {}): ObjectStore {
  const creds = { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey };
  const urlOf = (key: string) => {
    if (!KEY.test(key) || key.split("/").some((s) => s === "." || s === "..")) throw new ObjectStoreError("key", null);
    const path = key.split("/").map(uriEncode).join("/");
    const u = new URL(cfg.endpoint.origin);
    if (cfg.pathStyle) u.pathname = `/${cfg.bucket}/${path}`;
    else {
      u.hostname = `${cfg.bucket}.${u.hostname}`;
      u.pathname = `/${path}`;
    }
    return u;
  };

  async function send(op: string, method: string, key: string, body?: Buffer, extra: Record<string, string> = {}, call: { timeoutMs?: number; attempts?: number } = {}): Promise<Response | null> {
    const url = urlOf(key);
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
    async put(key, body, contentType = "application/octet-stream") {
      // Content-MD5 lets the provider refuse a body damaged in transit; the signed x-amz-content-sha256 binds the body to the signature.
      const res = await send("put", "PUT", key, body, {
        "content-type": contentType,
        "content-md5": createHash("md5").update(body).digest("base64"),
      });
      await res?.body?.cancel();
    },
    async get(key, maxBytes = Number.MAX_SAFE_INTEGER) {
      const res = await send("get", "GET", key);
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
      const res = await send("head", "HEAD", key);
      return res ? { size: Number(res.headers.get("content-length") ?? "0") } : null;
    },
    async delete(key, call) {
      const res = await send("delete", "DELETE", key, undefined, {}, call);
      await res?.body?.cancel();
    },
  };
}
