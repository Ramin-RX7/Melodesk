import fs, { type FileHandle } from "fs/promises";
import { UnsupportedTag } from "./tagWrites";
export const maxMovieBytes = 64 * 1024 * 1024;
export function requireSafe(ok: unknown): asserts ok {
  if (!ok) throw new UnsupportedTag();
}
export function atom(name: string, ...parts: Buffer[]) {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(parts.reduce((size, b) => size + b.length, 8));
  header.write(name, 4, 4, "latin1");
  return Buffer.concat([header, ...parts]);
}
export function children(data: Buffer, start = 8) {
  const boxes: Buffer[] = [];
  while (start < data.length) {
    requireSafe(start + 8 <= data.length && boxes.length < 100000);
    const size = data.readUInt32BE(start);
    requireSafe(size >= 8 && start + size <= data.length);
    boxes.push(data.subarray(start, start + size));
    start += size;
  }
  return boxes;
}
export const type = (box: Buffer) => box.toString("latin1", 4, 8);
export function child(parent: Buffer, name: string, start = 8) {
  const matches = children(parent, start).filter((b) => type(b) === name);
  requireSafe(matches.length <= 1);
  return matches[0] as Buffer | undefined;
}
async function readAt(file: FileHandle, position: number, size: number) {
  const data = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await file.read(data, offset, size - offset, position + offset);
    requireSafe(bytesRead);
    offset += bytesRead;
  }
  return data;
}

// Inspect only headers and the movie index. Large mdat payloads stay on disk.
export async function inspectMp4(filePath: string) {
  const file = await fs.open(filePath, "r");
  try {
    const { size } = await file.stat();
    let movie: Buffer | undefined;
    let position = 0;
    let media = false;
    let fragmented = false;
    for (let offset = 0, count = 0; offset < size; count++) {
      requireSafe(count < 10000);
      const header = await readAt(file, offset, 8);
      const name = type(header);
      let length = header.readUInt32BE();
      if (length === 1) {
        length = Number((await readAt(file, offset + 8, 8)).readBigUInt64BE());
        requireSafe(length >= 16);
      }
      if (!length) {
        fragmented = true;
        length = size - offset;
      }
      requireSafe(length >= 8 && offset + length <= size);
      if (name === "moof" || name === "sidx") fragmented = true;
      if (name === "mdat") media = true;
      if (name === "moov") {
        requireSafe(!movie && length <= maxMovieBytes && header.readUInt32BE() > 1);
        movie = await readAt(file, offset, length);
        position = offset;
      }
      offset += length;
    }
    requireSafe(movie && media);
    const streams = children(movie)
      .filter((b) => type(b) === "trak")
      .map((track) => {
        const mdia = child(track, "mdia");
        requireSafe(mdia);
        const handler = child(mdia, "hdlr")?.toString("latin1", 16, 20);
        const minf = child(mdia, "minf");
        const stbl = minf && child(minf, "stbl");
        const codec = stbl && child(stbl, "stsd")?.toString("latin1", 20, 24);
        requireSafe(handler && ((handler !== "soun" && handler !== "vide") || codec?.length === 4));
        return { handler, codec };
      });
    requireSafe(streams.some((s) => s.handler === "soun"));
    return { movie, position, size, streams, fragmented: fragmented || !!child(movie, "mvex") };
  } finally {
    await file.close();
  }
}
