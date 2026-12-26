// A real, whole PNG of one colour, for tests that need a picture a decoder accepts. `note` stands readable in a text chunk: another note is another file.
import { crc32, deflateSync } from "node:zlib";

const chunk = (name: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const [len, crc] = [Buffer.alloc(4), Buffer.alloc(4)];
  len.writeUInt32BE(data.length);
  crc.writeUInt32BE(crc32(body) >>> 0);
  return Buffer.concat([len, body, crc]);
};
const headOf = (width: number, height: number) => {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8); // 8 bit RGB
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head)]);
};
/** A PNG that names any size and is there to its end, without real pixels: for the checks on a signature or photo file, not for a decoder. `extra`: that many bytes more. */
export const pngNaming = (width: number, height: number, extra = 0): Buffer =>
  Buffer.concat([headOf(width, height), ...(extra ? [chunk("tEXt", Buffer.alloc(extra))] : []), chunk("IDAT", Buffer.alloc(32)), chunk("IEND", Buffer.alloc(0))]);

export function pngOf(width: number, height: number, [r, g, b]: [number, number, number] = [120, 160, 200], note = ""): Buffer {
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([r, g, b]))]);
  return Buffer.concat([headOf(width, height), ...(note ? [chunk("tEXt", Buffer.from(`Comment\0${note}`, "latin1"))] : []), chunk("IDAT", deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))), chunk("IEND", Buffer.alloc(0))]);
}
