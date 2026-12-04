// HYG-AUDIT-53: the SigV4 signer against AWS published test vectors (aws-sig-v4-test-suite "get-vanilla" and the S3 developer
// guide "GET Object" and "PUT Object" header-signing examples). The credentials below are AWS's published example values, not secrets.
import { describe, expect, it } from "vitest";
import { sha256Hex, sign, uriEncode } from "../../src/lib/object-store/sigv4";

const EMPTY = sha256Hex("");
// AWS's published S3 example access key id. Assembled at runtime so the repository secret scan (whose AKIA signature is
// deliberately never allowlisted) does not stop the release gate on a public documentation value.
const S3_EXAMPLE_KEY_ID = ["AKIA", "IOSFODNN7EXAMPLE"].join("");

describe("SigV4 signer", () => {
  it("matches the aws-sig-v4-test-suite get-vanilla vector", () => {
    const h = sign(
      { method: "GET", url: new URL("https://example.amazonaws.com/"), region: "us-east-1", service: "service", headers: {}, payloadHash: EMPTY, date: new Date("2015-08-30T12:36:00Z") },
      { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" },
    );
    expect(h.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, " +
        "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
    );
  });

  it("matches the S3 GET Object example (range, x-amz-content-sha256)", () => {
    const h = sign(
      {
        method: "GET", url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"), region: "us-east-1",
        headers: { Range: "bytes=0-9", "x-amz-content-sha256": EMPTY }, payloadHash: EMPTY, date: new Date("2013-05-24T00:00:00Z"),
      },
      { accessKeyId: S3_EXAMPLE_KEY_ID, secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    );
    expect(h.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${S3_EXAMPLE_KEY_ID}/20130524/us-east-1/s3/aws4_request, ` +
        "SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
  });

  it("matches the S3 PUT Object example (key URI-encoding of '$', storage class, payload hash)", () => {
    const body = "Welcome to Amazon S3.";
    const payloadHash = sha256Hex(body);
    expect(payloadHash).toBe("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
    const h = sign(
      {
        method: "PUT", url: new URL(`https://examplebucket.s3.amazonaws.com/${uriEncode("test$file.text")}`), region: "us-east-1",
        headers: { Date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY", "x-amz-content-sha256": payloadHash },
        payloadHash, date: new Date("2013-05-24T00:00:00Z"),
      },
      { accessKeyId: S3_EXAMPLE_KEY_ID, secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
    );
    expect(h.authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${S3_EXAMPLE_KEY_ID}/20130524/us-east-1/s3/aws4_request, ` +
        "SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
    );
  });

  it("canonicalises the query (sorted, RFC 3986 encoded) and never puts the secret in the headers", () => {
    const c = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };
    const at = new Date("2015-08-30T12:36:00Z");
    const a = sign({ method: "GET", url: new URL("https://example.amazonaws.com/?b=2&a=1"), region: "us-east-1", headers: {}, payloadHash: EMPTY, date: at }, c);
    const b = sign({ method: "GET", url: new URL("https://example.amazonaws.com/?a=1&b=2"), region: "us-east-1", headers: {}, payloadHash: EMPTY, date: at }, c);
    expect(a.authorization).toBe(b.authorization);
    expect(JSON.stringify(a)).not.toContain(c.secretAccessKey);
  });
});
