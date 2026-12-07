// HYG-AUDIT-78: ListObjectsV2 for the orphan GC — the XML parser, the SigV4 signature of a list request (AWS published example and
// an independent canonical-request check of the continuation-token encoding) and the client's request shape (fetch stubbed; no
// network). The credentials below are AWS's published example values or throwaway strings, not secrets.
import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createObjectStore, ObjectStoreError, parseListObjectsV2 } from "../../src/lib/object-store/client";
import { sha256Hex, sign } from "../../src/lib/object-store/sigv4";

const EMPTY = sha256Hex("");
const S3_EXAMPLE_KEY_ID = ["AKIA", "IOSFODNN7EXAMPLE"].join(""); // see sigv4.test.ts: assembled so the secret scan stays strict

const page = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>\n<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${body}</ListBucketResult>`;

describe("parseListObjectsV2", () => {
  it("reads Contents/Key and LastModified, IsTruncated and NextContinuationToken (entities decoded)", () => {
    const r = parseListObjectsV2(page(`<Name>b</Name><Prefix>tenants/</Prefix><KeyCount>2</KeyCount><MaxKeys>2</MaxKeys>
      <IsTruncated>true</IsTruncated><ContinuationToken>old</ContinuationToken>
      <Contents><Key>tenants/a/clinical-media/1</Key><LastModified>2026-12-01T10:00:00.000Z</LastModified><ETag>&quot;x&quot;</ETag><Size>5</Size></Contents>
      <Contents><Key>tenants/a/x&amp;y</Key><LastModified>2026-12-02T10:00:00Z</LastModified><Size>1</Size></Contents>
      <NextContinuationToken>1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=+a</NextContinuationToken>`));
    expect(r.objects).toEqual([
      { key: "tenants/a/clinical-media/1", lastModified: new Date("2026-12-01T10:00:00.000Z") },
      { key: "tenants/a/x&y", lastModified: new Date("2026-12-02T10:00:00Z") },
    ]);
    expect(r.next).toBe("1ueGcxLPRx1Tr/XYExHnhbYLgveDs2J/wm36Hy4vbOwM=+a"); // NextContinuationToken, not the echoed ContinuationToken
  });

  it("an untruncated or empty page has no next token", () => {
    expect(parseListObjectsV2(page(`<IsTruncated>false</IsTruncated><KeyCount>0</KeyCount>`))).toEqual({ objects: [], next: null });
    expect(parseListObjectsV2(page(`<KeyCount>0</KeyCount>`))).toEqual({ objects: [], next: null });
  });

  it("refuses what it cannot read fully: not a ListBucketResult, a truncated page without a token, a bad date, a missing key", () => {
    const bad = (x: string) => expect(() => parseListObjectsV2(x)).toThrow(ObjectStoreError);
    bad(`<Error><Code>AccessDenied</Code></Error>`);
    bad(page(`<IsTruncated>true</IsTruncated>`));
    bad(page(`<Contents><Key>k</Key><LastModified>kemarin</LastModified></Contents>`));
    bad(page(`<Contents><LastModified>2026-12-01T10:00:00Z</LastModified></Contents>`));
  });
});

// An independent SigV4 canonical request (AWS SigV4 docs, "Create a canonical request"): the query parameters sorted by name, each
// name and value RFC 3986-encoded once ('/' → %2F, '+' → %2B, '=' → %3D).
function expectedSignature(o: { method: string; host: string; path: string; query: [string, string][]; headers: Record<string, string>; secret: string; region: string; at: string }) {
  const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const q = o.query.map(([k, v]) => [enc(k), enc(v)]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("&");
  const h: Record<string, string> = { ...o.headers, host: o.host, "x-amz-date": o.at };
  const names = Object.keys(h).sort();
  const canonical = [o.method, o.path, q, names.map((n) => `${n}:${h[n]}\n`).join(""), names.join(";"), EMPTY].join("\n");
  const day = o.at.slice(0, 8);
  const scope = `${day}/${o.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", o.at, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const mac = (k: Buffer | string, s: string) => createHmac("sha256", k).update(s).digest();
  return createHmac("sha256", mac(mac(mac(mac(`AWS4${o.secret}`, day), o.region), "s3"), "aws4_request")).update(toSign).digest("hex");
}

describe("SigV4 for a bucket listing", () => {
  it("matches the S3 developer guide GET Bucket (List Objects) example (?max-keys=2&prefix=J)", () => {
    const h = sign(
      { method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J"), region: "us-east-1",
        headers: { "x-amz-content-sha256": EMPTY }, payloadHash: EMPTY, date: new Date("2013-05-24T00:00:00Z") },
      { accessKeyId: S3_EXAMPLE_KEY_ID, secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    );
    expect(h.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${S3_EXAMPLE_KEY_ID}/20130524/us-east-1/s3/aws4_request, ` +
        "SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
    );
  });
});

describe("ObjectStore.list (fetch stubbed)", () => {
  afterEach(() => vi.unstubAllGlobals());
  const creds = { accessKeyId: "uji-akses", secretAccessKey: "uji-rahasia+/=" };
  const at = new Date("2026-12-07T01:02:03Z");

  function stub(status: number, body: string) {
    const calls: { url: URL; init: RequestInit }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (u: URL, init: RequestInit) => {
      calls.push({ url: new URL(u), init });
      return new Response(status === 404 ? "<Error><Code>NoSuchBucket</Code></Error>" : body, { status });
    }));
    return calls;
  }

  it("path style: GET /<bucket>?list-type=2&max-keys&prefix&continuation-token, query encoded once and signed as sent", async () => {
    const calls = stub(200, page(`<IsTruncated>false</IsTruncated>`));
    const os = createObjectStore({ endpoint: new URL("http://127.0.0.1:9000"), region: "id-jkt-1", bucket: "klinik-uji", ...creds, pathStyle: true }, { now: () => at });
    const token = "1ueGcx+LPR/x1Tr=";
    expect(await os.list("tenants/", { token, maxKeys: 5000 })).toEqual({ objects: [], next: null });
    const { url, init } = calls[0];
    expect(init.method).toBe("GET");
    expect(url.pathname).toBe("/klinik-uji");
    expect(url.search).toBe("?list-type=2&max-keys=1000&prefix=tenants%2F&continuation-token=1ueGcx%2BLPR%2Fx1Tr%3D");
    const headers = init.headers as Record<string, string>;
    const sig = expectedSignature({
      method: "GET", host: "127.0.0.1:9000", path: "/klinik-uji",
      query: [["list-type", "2"], ["max-keys", "1000"], ["prefix", "tenants/"], ["continuation-token", token]],
      headers: { "x-amz-content-sha256": EMPTY }, secret: creds.secretAccessKey, region: "id-jkt-1", at: "20261207T010203Z",
    });
    expect(headers.authorization).toContain(`Signature=${sig}`);
    expect(headers.authorization).not.toContain(creds.secretAccessKey);
  });

  it("virtual host: GET https://<bucket>.<host>/?…; no token on the first page", async () => {
    const calls = stub(200, page(`<IsTruncated>false</IsTruncated>`));
    const os = createObjectStore({ endpoint: new URL("https://s3.example.test"), region: "auto", bucket: "klinik-uji", ...creds, pathStyle: false }, { now: () => at });
    await os.list("tenants/");
    expect(calls[0].url.host).toBe("klinik-uji.s3.example.test");
    expect(calls[0].url.pathname).toBe("/");
    expect(calls[0].url.search).toBe("?list-type=2&max-keys=1000&prefix=tenants%2F");
  });

  it("refuses a malformed prefix before any request; a missing bucket (404) is an error, never an empty listing", async () => {
    const calls = stub(404, "");
    const os = createObjectStore({ endpoint: new URL("http://127.0.0.1:9000"), region: "id-jkt-1", bucket: "klinik-uji", ...creds, pathStyle: true }, { now: () => at });
    for (const p of ["tenants", "", "../", "tenants/../", "tenants//"]) await expect(os.list(p)).rejects.toMatchObject({ op: "key" });
    expect(calls).toHaveLength(0);
    await expect(os.list("tenants/", { attempts: 1 })).rejects.toMatchObject({ op: "list", status: 404 });
  });
});
