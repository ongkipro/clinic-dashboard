// Object-store configuration (HYG-AUDIT-53, ARCH-9, DEC-153): endpoint, region, bucket and keys come from the environment only,
// never from code. All six variables or none: none keeps the database stores (pilot default); a partial set fails startup with
// the names of the missing or malformed variables, never a value: the worker exits 1, the app server answers every request 500.
// Patient bytes are encrypted before upload with the KEK ring
// (crypt.ts), so a configured store also needs KEK_FILE.
export const OBJECT_STORE_VARS = [
  "OBJECT_STORE_ENDPOINT",
  "OBJECT_STORE_REGION",
  "OBJECT_STORE_BUCKET",
  "OBJECT_STORE_ACCESS_KEY_ID",
  "OBJECT_STORE_SECRET_ACCESS_KEY",
  "OBJECT_STORE_PATH_STYLE",
] as const;

export type ObjectStoreConfig = {
  endpoint: URL;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle: boolean;
};

export class ObjectStoreConfigError extends Error {
  override name = "ObjectStoreConfigError"; // the worker logs only the error name (runner.ts errorCodeOf)
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// S3 bucket naming (3–63 lower-case letters, digits, dots, hyphens); a DNS label when virtual-host addressing is used.
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

export function parseObjectStoreConfig(env: Record<string, string | undefined>): ObjectStoreConfig | null {
  const set = OBJECT_STORE_VARS.filter((n) => (env[n] ?? "").trim() !== "");
  if (set.length === 0) return null;
  const bad: string[] = OBJECT_STORE_VARS.filter((n) => !set.includes(n));
  const v = (n: (typeof OBJECT_STORE_VARS)[number]) => (env[n] ?? "").trim();
  let endpoint: URL | null = null;
  try {
    endpoint = new URL(v("OBJECT_STORE_ENDPOINT"));
  } catch {
    /* reported below */
  }
  // https only; plain http is allowed for a loopback test server (local MinIO), never for a remote host.
  if (set.includes("OBJECT_STORE_ENDPOINT") && (!endpoint || endpoint.username || endpoint.password || endpoint.search || (endpoint.pathname !== "/" && endpoint.pathname !== "")
    || !(endpoint.protocol === "https:" || (endpoint.protocol === "http:" && LOOPBACK.has(endpoint.hostname))))) bad.push("OBJECT_STORE_ENDPOINT (https://host[:port], no path)");
  if (set.includes("OBJECT_STORE_REGION") && !/^[a-z0-9-]{1,32}$/.test(v("OBJECT_STORE_REGION"))) bad.push("OBJECT_STORE_REGION");
  if (set.includes("OBJECT_STORE_BUCKET") && !BUCKET.test(v("OBJECT_STORE_BUCKET"))) bad.push("OBJECT_STORE_BUCKET");
  if (set.includes("OBJECT_STORE_PATH_STYLE") && !/^(true|false)$/.test(v("OBJECT_STORE_PATH_STYLE"))) bad.push("OBJECT_STORE_PATH_STYLE (true|false)");
  // Virtual-host addressing puts the bucket in the TLS host name: a dotted bucket breaks the provider's wildcard certificate.
  if (v("OBJECT_STORE_PATH_STYLE") === "false" && v("OBJECT_STORE_BUCKET").includes(".")) bad.push("OBJECT_STORE_BUCKET (no dots with OBJECT_STORE_PATH_STYLE=false)");
  if (set.length === OBJECT_STORE_VARS.length && !(env.KEK_FILE ?? "").trim()) bad.push("KEK_FILE (objects are encrypted before upload)");
  if (bad.length) {
    throw new ObjectStoreConfigError(`object store configuration is incomplete or invalid; set all or none of ${OBJECT_STORE_VARS.join(", ")}. Problem: ${bad.join(", ")}`);
  }
  return {
    endpoint: endpoint!,
    region: v("OBJECT_STORE_REGION"),
    bucket: v("OBJECT_STORE_BUCKET"),
    accessKeyId: v("OBJECT_STORE_ACCESS_KEY_ID"),
    secretAccessKey: v("OBJECT_STORE_SECRET_ACCESS_KEY"),
    pathStyle: v("OBJECT_STORE_PATH_STYLE") === "true",
  };
}

// The write-once bucket of the audit copies (src/workers/audit.ts), at the provider and with the keys of OBJECT_STORE_*. Unset = no copies.
export function auditCopyBucket(env: Record<string, string | undefined> = process.env): string | null {
  const name = (env.AUDIT_COPY_BUCKET ?? "").trim();
  if (!name) return null;
  const store = parseObjectStoreConfig(env);
  if (!store) throw new ObjectStoreConfigError("AUDIT_COPY_BUCKET needs OBJECT_STORE_*");
  if (!BUCKET.test(name) || name === store.bucket || (!store.pathStyle && name.includes("."))) {
    throw new ObjectStoreConfigError("AUDIT_COPY_BUCKET must be a bucket name other than OBJECT_STORE_BUCKET");
  }
  return name;
}

let cached: ObjectStoreConfig | null | undefined;
// The process-wide configuration, read once. Called at startup (src/instrumentation.ts register), so with a partial set the
// app server answers every request 500 (Next 16.4 keeps the process up after register() throws); every store selector calls it too.
export function objectStoreConfig(): ObjectStoreConfig | null {
  if (cached === undefined) cached = parseObjectStoreConfig(process.env);
  return cached;
}
