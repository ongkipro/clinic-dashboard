// HYG-AUDIT-53: the object-store configuration is all-or-nothing, names problems without printing values, and needs the KEK.
import { describe, expect, it } from "vitest";
import { OBJECT_STORE_VARS, ObjectStoreConfigError, parseObjectStoreConfig } from "../../src/lib/object-store/config";
import { assertWorkerStartup } from "../../src/workers/runner";

const secret = `uji-${crypto.randomUUID()}`;
const full = {
  OBJECT_STORE_ENDPOINT: "https://s3.example.test",
  OBJECT_STORE_REGION: "id-jkt-1",
  OBJECT_STORE_BUCKET: "klinik-sintetis",
  OBJECT_STORE_ACCESS_KEY_ID: "AKIASINTETIS",
  OBJECT_STORE_SECRET_ACCESS_KEY: secret,
  OBJECT_STORE_PATH_STYLE: "true",
  KEK_FILE: "/run/secrets/kek",
};
const refused = (env: Record<string, string | undefined>) => {
  try {
    parseObjectStoreConfig(env);
  } catch (e) {
    expect(e).toBeInstanceOf(ObjectStoreConfigError);
    return (e as Error).message;
  }
  throw new Error("expected a refusal");
};

describe("object store configuration", () => {
  it("is off with no variables (the database stores stay)", () => {
    expect(parseObjectStoreConfig({})).toBeNull();
    expect(parseObjectStoreConfig({ KEK_FILE: "/k", OBJECT_STORE_BUCKET: "  " })).toBeNull();
  });

  it("parses a full set", () => {
    const c = parseObjectStoreConfig(full)!;
    expect({ ...c, endpoint: c.endpoint.origin }).toEqual({
      endpoint: "https://s3.example.test", region: "id-jkt-1", bucket: "klinik-sintetis", accessKeyId: "AKIASINTETIS", secretAccessKey: secret, pathStyle: true,
    });
    expect(parseObjectStoreConfig({ ...full, OBJECT_STORE_PATH_STYLE: "false" })!.pathStyle).toBe(false);
    expect(parseObjectStoreConfig({ ...full, OBJECT_STORE_ENDPOINT: "http://127.0.0.1:9000" })!.endpoint.port).toBe("9000");
  });

  it("refuses every partial set, naming the missing variables and never a value", () => {
    for (const drop of OBJECT_STORE_VARS) {
      const msg = refused({ ...full, [drop]: undefined });
      expect(msg).toContain(drop);
      expect(msg).not.toContain(secret);
      expect(msg).not.toContain("AKIASINTETIS");
    }
    expect(refused({ OBJECT_STORE_SECRET_ACCESS_KEY: secret })).not.toContain(secret);
  });

  it("refuses a malformed value, a remote plain-http endpoint, credentials or a path in the URL, and a missing KEK", () => {
    expect(refused({ ...full, OBJECT_STORE_ENDPOINT: "http://s3.example.test" })).toContain("OBJECT_STORE_ENDPOINT");
    expect(refused({ ...full, OBJECT_STORE_ENDPOINT: "https://u:p@s3.example.test" })).toContain("OBJECT_STORE_ENDPOINT");
    expect(refused({ ...full, OBJECT_STORE_ENDPOINT: "https://s3.example.test/bucket" })).toContain("OBJECT_STORE_ENDPOINT");
    expect(refused({ ...full, OBJECT_STORE_ENDPOINT: "bukan url" })).toContain("OBJECT_STORE_ENDPOINT");
    expect(refused({ ...full, OBJECT_STORE_BUCKET: "Bucket_Besar" })).toContain("OBJECT_STORE_BUCKET");
    expect(refused({ ...full, OBJECT_STORE_REGION: "ID JKT" })).toContain("OBJECT_STORE_REGION");
    expect(refused({ ...full, OBJECT_STORE_PATH_STYLE: "yes" })).toContain("OBJECT_STORE_PATH_STYLE");
    expect(refused({ ...full, KEK_FILE: undefined })).toContain("KEK_FILE");
    expect(refused({ ...full, OBJECT_STORE_PATH_STYLE: "false", OBJECT_STORE_BUCKET: "klinik.sintetis" })).toContain("no dots");
    expect(parseObjectStoreConfig({ ...full, OBJECT_STORE_BUCKET: "klinik.sintetis" })!.bucket).toBe("klinik.sintetis");
  });

  it("the worker refuses to start on the app's rule: a partial set throws, none or all six start", () => {
    expect(() => assertWorkerStartup({ OBJECT_STORE_BUCKET: "klinik-sintetis" })).toThrow(ObjectStoreConfigError);
    const e = (() => { try { assertWorkerStartup({ ...full, OBJECT_STORE_REGION: undefined }); } catch (x) { return x as Error; } })();
    expect(e?.name).toBe("ObjectStoreConfigError"); // the worker's fatal log prints the name only
    expect(e?.message).toContain("OBJECT_STORE_REGION");
    expect(e?.message).not.toContain(secret);
    expect(() => assertWorkerStartup({})).not.toThrow();
    expect(() => assertWorkerStartup(full)).not.toThrow();
  });
});
