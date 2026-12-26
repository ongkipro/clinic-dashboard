// Where a JPEG, PNG or WebP ends, or null when it is not one or not there to its end. The type check of the server reads only the head, and a browser draws a half-sent file as
// far as it goes and leaves the rest blank, without an error. One walk for both, so no Node import here. What may follow the end is for the caller: phones append a second
// picture or a short film to a JPEG. No decoder: damaged pixels inside a complete file are not seen (PNG: they are, when `crc` is given).
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function imageEnd(b: Uint8Array, crc?: (part: Uint8Array) => number): number | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const text = (at: number) => String.fromCharCode(...b.subarray(at, at + 4));
  if (PNG.every((x, i) => b[i] === x)) {
    let data = false;
    for (let i = 8; i + 12 <= b.length; ) {
      const end = i + 8 + v.getUint32(i);
      if (end + 4 > b.length || (crc && crc(b.subarray(i + 4, end)) >>> 0 !== v.getUint32(end))) return null;
      if (text(i + 4) === "IEND") return data && v.getUint32(i) === 0 ? end + 4 : null;
      data ||= text(i + 4) === "IDAT";
      i = end + 4;
    }
    return null;
  }
  if (b.length >= 12 && text(0) === "RIFF" && text(8) === "WEBP") {
    const end = 8 + v.getUint32(4, true);
    if (end > b.length) return null;
    let data = false;
    let i = 12;
    while (i + 8 <= end) {
      const size = v.getUint32(i + 4, true);
      if (i + 8 + size > end) return null;
      data ||= ["VP8 ", "VP8L", "ANMF"].includes(text(i));
      i += 8 + size + (size & 1);
    }
    return data && i >= end ? end : null; // no half chunk behind the last one
  }
  return b[0] === 0xff && b[1] === 0xd8 ? jpegEnd(b, v) : null;
}

/** A JPEG, PNG or WebP that stops before its end. False for anything else (a PDF, a HEIC of a phone): that is not judged here. */
export function cutOff(b: Uint8Array): boolean {
  const at = (from: number, name: string) => String.fromCharCode(...b.subarray(from, from + 4)) === name;
  const known = PNG.every((x, i) => b[i] === x) || (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) || (at(0, "RIFF") && at(8, "WEBP"));
  return known && imageEnd(b) === null;
}

// Segment by segment, so an end marker inside one (the thumbnail of a camera) does not count. Behind a scan header comes the picture data, in which ff is followed by 00 or a
// restart mark; the next real marker is another table, another scan (progressive) or the end.
function jpegEnd(b: Uint8Array, v: DataView): number | null {
  let frame = false;
  let scan = false;
  for (let i = 2; i + 2 <= b.length; ) {
    if (b[i] !== 0xff) return null;
    const mark = b[i + 1];
    if (mark === 0xff) { i += 1; continue; } // a fill byte
    if (mark === 0xd9) return frame && scan ? i + 2 : null;
    if (mark === 0x01 || (mark >= 0xd0 && mark <= 0xd7)) { i += 2; continue; }
    if (mark === 0x00 || mark === 0xd8) return null; // a second picture begins before this one ended
    if (i + 4 > b.length || v.getUint16(i + 2) < 2) return null;
    i += 2 + v.getUint16(i + 2);
    frame ||= mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark);
    if (mark !== 0xda) continue;
    scan = true;
    for (; i < b.length; i += 1) {
      if (b[i] !== 0xff) continue;
      while (b[i + 1] === 0xff) i += 1; // fill bytes, also before a restart mark
      if (b[i + 1] !== 0 && !(b[i + 1] >= 0xd0 && b[i + 1] <= 0xd7)) break;
    }
  }
  return null;
}
