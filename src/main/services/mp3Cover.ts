import path from "path";
import { contentHash } from "./artCacheService";
import { UnsupportedTag } from "./tagWrites";
import { replaceMp3Tag, withMp3Frame } from "./mp3Lyrics";

export type CoverImage = { bytes: Buffer; mime: "image/png" | "image/jpeg" };

export function withMp3Cover(original: Buffer, image: CoverImage) {
  return withMp3Frame(
    original,
    (version) => (version === 2 ? "PIC" : "APIC"),
    (existing, version) => {
      if (existing) {
        const typeOffset = version === 2 ? 4 : existing.indexOf(0, 1) + 1;
        if (!typeOffset || typeOffset >= existing.length) throw new UnsupportedTag();
        if (existing[typeOffset] !== 3) return;
      }
      const format =
        version === 2 ? (image.mime === "image/png" ? "PNG" : "JPG") : image.mime + "\0";
      return Buffer.concat([Buffer.from("\0" + format + "\x03\0", "latin1"), image.bytes]);
    },
  );
}

export function replaceMp3Cover(filePath: string, revision: string, image: CoverImage) {
  const hash = contentHash(image.bytes);
  return replaceMp3Tag(
    filePath,
    revision,
    (original) => withMp3Cover(original, image),
    (metadata) =>
      !!metadata.format?.endsWith("Layer 3") &&
      !!metadata.picture &&
      path.parse(metadata.picture).name === hash,
  );
}
