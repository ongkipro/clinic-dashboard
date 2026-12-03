// The type and pixel size of an uploaded file, read from its own bytes (never the name or the declared type):
// PDF by its header; PNG by signature and IHDR; JPEG by SOI and the first SOF marker; WebP by its RIFF header and
// first chunk (DEC-153). Corrupt or truncated headers are refused (null). No dependency.
export type Sniffed = { contentType: "application/pdf" } | { contentType: "image/png" | "image/jpeg" | "image/webp"; width: number; height: number };

const startsWith = (b: Buffer, sig: number[]) => b.length >= sig.length && sig.every((x, i) => b[i] === x);

export function sniff(b: Buffer): Sniffed | null {
  if (startsWith(b, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { contentType: "application/pdf" };
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    if (b.length < 24 || b.toString("latin1", 12, 16) !== "IHDR") return null;
    const width = b.readUInt32BE(16);
    const height = b.readUInt32BE(20);
    return width >= 1 && height >= 1 && width <= 20000 && height <= 20000 ? { contentType: "image/png", width, height } : null;
  }
  if (startsWith(b, [0xff, 0xd8, 0xff])) {
    // Walk the marker segments to the first SOF (C0–CF except C4 DHT, C8 JPG, CC DAC).
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      if (marker === 0xd9 || marker === 0xda) return null; // end or scan before any frame header
      const len = b.readUInt16BE(i + 2);
      if (len < 2 || i + 2 + len > b.length) return null;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (len < 7) return null;
        const height = b.readUInt16BE(i + 5);
        const width = b.readUInt16BE(i + 7);
        return width >= 1 && height >= 1 ? { contentType: "image/jpeg", width, height } : null;
      }
      i += 2 + len;
    }
    return null;
  }
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") return webp(b);
  return null;
}

const side = (n: number) => n >= 1 && n <= 20000;
// RIFF size (LE, bytes after the size field) must fit the buffer, and the first chunk (FourCC at 12, size at 16, data at 20) must fit
// the RIFF. VP8 (lossy): a key-frame tag (3 bytes), start code 9d 01 2a, then 14-bit width / height (LE, upper 2 bits are scale).
// VP8L (lossless): signature 0x2f, then 14-bit width-1 and height-1 packed LSB-first. VP8X (extended): flags + 3 reserved bytes, then
// 24-bit canvas width-1 and height-1 (LE) at offsets 24 and 27.
function webp(b: Buffer): Sniffed | null {
  if (b.length < 20) return null;
  const riff = b.readUInt32LE(4);
  const chunk = b.toString("latin1", 12, 16);
  const size = b.readUInt32LE(16);
  if (riff < 12 || riff + 8 > b.length || 20 + size > riff + 8) return null;
  let width: number;
  let height: number;
  if (chunk === "VP8 ") {
    if (size < 10 || b.length < 30 || (b[20] & 1) !== 0 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    width = b.readUInt16LE(26) & 0x3fff;
    height = b.readUInt16LE(28) & 0x3fff;
  } else if (chunk === "VP8L") {
    if (size < 5 || b.length < 25 || b[20] !== 0x2f) return null;
    width = 1 + (b[21] | ((b[22] & 0x3f) << 8));
    height = 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10));
  } else if (chunk === "VP8X") {
    if (size < 10 || b.length < 30) return null;
    width = 1 + b.readUIntLE(24, 3);
    height = 1 + b.readUIntLE(27, 3);
  } else return null;
  return side(width) && side(height) ? { contentType: "image/webp", width, height } : null;
}

// Whether an image still carries EXIF or XMP metadata (camera, time, GPS location): a JPEG APP1 "Exif" or XMP segment before the first
// scan, a PNG eXIf chunk or XMP text chunk, or a WebP EXIF / XMP chunk. The app's upload path re-encodes in the browser, which drops it;
// the server refuses a photo that still has it so a client that skips the panel cannot store a location (DEC-153, privacy 13). A broken JPEG segment refuses;
// PNG/WebP stop at the first chunk that does not fit (nothing after it can be read).
export function hasExif(b: Buffer): boolean {
  if (startsWith(b, [0xff, 0xd8, 0xff])) {
    let i = 2;
    while (i + 4 <= b.length) {
      if (b[i] !== 0xff) return true;
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      if (marker === 0xda || marker === 0xd9) return false;
      const len = b.readUInt16BE(i + 2);
      if (len < 2 || i + 2 + len > b.length) return true;
      if (marker === 0xe1 && len >= 8 && (b.toString("latin1", i + 4, i + 10) === "Exif\0\0" || b.toString("latin1", i + 4, i + 32) === "http://ns.adobe.com/xap/1.0/")) return true;
      i += 2 + len;
    }
    return false;
  }
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    let i = 8;
    while (i + 8 <= b.length) {
      const len = b.readUInt32BE(i);
      const type = b.toString("latin1", i + 4, i + 8);
      if (type === "eXIf" || ((type === "iTXt" || type === "tEXt" || type === "zTXt") && b.toString("latin1", i + 8, i + 8 + Math.min(len, 17)) === "XML:com.adobe.xmp")) return true;
      if (type === "IEND") return false;
      if (len > b.length - i - 12) return false; // truncated: no complete chunk can follow
      i += 12 + len;
    }
    return false;
  }
  if (b.length >= 12 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
    let i = 12;
    while (i + 8 <= b.length) {
      const type = b.toString("latin1", i, i + 4);
      const len = b.readUInt32LE(i + 4);
      if (type === "EXIF" || type === "XMP ") return true;
      if (len > b.length - i - 8) return false; // truncated: no complete chunk can follow
      i += 8 + len + (len & 1);
    }
    return false;
  }
  return false;
}
