// Client-side envelope encryption of objects (HYG-AUDIT-53, ARCH-7, DEC-009): the bucket provider never sees plaintext or a key.
// Each object gets a fresh random 256-bit data key; AES-256-GCM encrypts the bytes, and the current KEK of the ring (KEK_FILE,
// src/lib/keys) wraps the data key. Both ciphertexts are bound by AAD to the object key — which always names the tenant
// (tenants/<tenant>/… for media, exports/tenants/<tenant>/… for exports; TEN-4) — so an object copied to another tenant's or another file's key does not decrypt.
//
// Why a per-object data key and not the tenant DEK of src/lib/keys/runtime.ts: media uploaders (BC, doctor, nurse) may not create
// the tenant DEK (tenant_data_key_ensure is FO / central CS only) and the export worker runs unbound (tenant_data_keys_for needs a
// staff context). The KEK ring is the same custody either way. KEK rotation: older KEK versions stay in the ring to read.
// lazy: no re-wrap job for objects; upgrade = rewrite the 4+4+12+48-byte header of each object under the new KEK.
//
// Layout: "KMO1" | kekVersion (u32 BE) | wrapIv (12) | wrappedKey (32) | wrapTag (16) | iv (12) | tag (16) | ciphertext
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { KekRing } from "../keys/envelope";

const MAGIC = Buffer.from("KMO1", "latin1");
const HEAD = 4 + 4 + 12 + 32 + 16 + 12 + 16;

export class ObjectCryptError extends Error {
  constructor() {
    super("object decryption failed (wrong key, wrong object key or tampered object)");
  }
}

function gcm(key: Buffer, iv: Buffer, aad: string, data: Buffer): [Buffer, Buffer] {
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return [ct, c.getAuthTag()];
}
function ungcm(key: Buffer, iv: Buffer, aad: string, data: Buffer, tag: Buffer): Buffer {
  const d = createDecipheriv("aes-256-gcm", key, iv);
  d.setAAD(Buffer.from(aad, "utf8"));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}

export function sealObject(ring: KekRing, objectKey: string, plaintext: Buffer): Buffer {
  const kek = ring.keys.get(ring.current);
  if (!kek || kek.length !== 32) throw new ObjectCryptError();
  const dek = randomBytes(32);
  try {
    const ver = Buffer.alloc(4);
    ver.writeUInt32BE(ring.current);
    const wrapIv = randomBytes(12);
    const [wrapped, wrapTag] = gcm(kek, wrapIv, `objdek|${objectKey}|${ring.current}`, dek);
    const iv = randomBytes(12);
    const [ct, tag] = gcm(dek, iv, `obj|${objectKey}`, plaintext);
    return Buffer.concat([MAGIC, ver, wrapIv, wrapped, wrapTag, iv, tag, ct]);
  } finally {
    dek.fill(0);
  }
}

export function openObject(ring: KekRing, objectKey: string, blob: Buffer): Buffer {
  if (blob.length < HEAD || !blob.subarray(0, 4).equals(MAGIC)) throw new ObjectCryptError();
  const v = blob.readUInt32BE(4);
  const kek = ring.keys.get(v);
  if (!kek || kek.length !== 32) throw new ObjectCryptError();
  let o = 8;
  const take = (n: number) => blob.subarray(o, (o += n));
  const wrapIv = take(12), wrapped = take(32), wrapTag = take(16), iv = take(12), tag = take(16);
  let dek: Buffer | undefined;
  try {
    dek = ungcm(kek, wrapIv, `objdek|${objectKey}|${v}`, wrapped, wrapTag);
    return ungcm(dek, iv, `obj|${objectKey}`, blob.subarray(HEAD), tag);
  } catch {
    throw new ObjectCryptError();
  } finally {
    dek?.fill(0);
  }
}
