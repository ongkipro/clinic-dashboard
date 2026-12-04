// HYG-AUDIT-53: client-side envelope encryption of objects — the bucket holds ciphertext bound to its key; another key, a tampered
// byte or an unloaded KEK version does not decrypt.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { KekRing } from "../../src/lib/keys/envelope";
import { ObjectCryptError, openObject, sealObject } from "../../src/lib/object-store/crypt";

const ring: KekRing = { current: 1, keys: new Map([[1, randomBytes(32)]]) };
const A = "tenants/00000000-0000-7000-8000-00000000000a/clinical-media/" + "a".repeat(64);
const B = "tenants/00000000-0000-7000-8000-00000000000b/clinical-media/" + "a".repeat(64);
const plain = Buffer.from("foto sintetis, bukan data pasien", "utf8");

describe("object encryption", () => {
  it("round-trips and hides the plaintext", () => {
    const blob = sealObject(ring, A, plain);
    expect(blob.includes(plain)).toBe(false);
    expect(openObject(ring, A, blob).equals(plain)).toBe(true);
    expect(sealObject(ring, A, plain).equals(blob)).toBe(false); // fresh key and IV per upload
  });

  it("refuses another object key (another tenant), a flipped byte, a short blob and an unloaded KEK", () => {
    const blob = sealObject(ring, A, plain);
    expect(() => openObject(ring, B, blob)).toThrow(ObjectCryptError);
    for (const at of [10, 40, 80, blob.length - 1]) {
      const t = Buffer.from(blob);
      t[at] ^= 1;
      expect(() => openObject(ring, A, t)).toThrow(ObjectCryptError);
    }
    expect(() => openObject(ring, A, blob.subarray(0, 50))).toThrow(ObjectCryptError);
    expect(() => openObject({ current: 2, keys: new Map([[2, randomBytes(32)]]) }, A, blob)).toThrow(ObjectCryptError);
  });

  it("reads an object sealed under an older KEK still in the ring after rotation", () => {
    const blob = sealObject(ring, A, plain);
    const rotated: KekRing = { current: 2, keys: new Map([[1, ring.keys.get(1)!], [2, randomBytes(32)]]) };
    expect(openObject(rotated, A, blob).equals(plain)).toBe(true);
    expect(sealObject(rotated, A, plain).readUInt32BE(4)).toBe(2);
  });
});
