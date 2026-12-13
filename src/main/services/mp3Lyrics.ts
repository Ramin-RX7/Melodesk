import { randomUUID } from "crypto";
import { constants, type BigIntStats } from "fs";
import fs from "fs/promises";
import path from "path";
import { importEsm } from "./esmImport";
import { readLyricsMetadata, readSongMetadata, SYNCED_LYRICS_DESCRIPTOR } from "./metadataService";
import type { TagEdits } from "../../renderer/types";
import type { TimedLyric } from "../../utils/syncedLyrics";

type Id3 = {
  default: {
    create: (tags: { unsynchronisedLyrics: { language: string; text: string } }) => Buffer;
  };
};
let id3: Id3 | undefined;
const writes = new Map<string, Promise<unknown>>();

export async function serializeTagWrite<T>(filePath: string, write: () => T | Promise<T>) {
  const pending = (writes.get(filePath) ?? Promise.resolve()).then(write, write);
  writes.set(filePath, pending);
  try {
    return await pending;
  } finally {
    if (writes.get(filePath) === pending) writes.delete(filePath);
  }
}

export const fileRevision = (stats: BigIntStats) =>
  [stats.dev, stats.ino, stats.size, stats.mtimeNs, stats.ctimeNs].join(":");

export class UnsupportedTag extends Error {}

function readSyncsafe(bytes: Buffer) {
  let value = 0;
  for (const byte of bytes) {
    if (byte > 127) throw new UnsupportedTag();
    value = (value << 7) | byte;
  }
  return value;
}

function writeSyncsafe(bytes: Buffer, offset: number, value: number) {
  if (value >= 0x10000000) throw new UnsupportedTag();
  for (let index = offset + 3; index >= offset; index--) {
    bytes[index] = value & 127;
    value >>>= 7;
  }
}

// Keep the existing tag version and copy unrelated frames verbatim. Layouts with extended
// headers, tag-level unsynchronisation or a footer need additional bookkeeping.
export function withMp3Frame(
  original: Buffer,
  frameIdFor: (version: number) => string,
  replace: (payload: Buffer | undefined, version: number) => Buffer | null | undefined,
  allMatches = false,
): Buffer {
  if (original.toString("latin1", 0, 3) !== "ID3") {
    const bytes = replace(undefined, 3);
    if (bytes === null) return original;
    if (!bytes) throw new UnsupportedTag();
    const frame = encodeFrame(frameIdFor(3), 3, bytes);
    const header = Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, 0]);
    writeSyncsafe(header, 6, frame.length);
    return Buffer.concat([header, frame, original]);
  }
  const version = original[3];
  if (
    original.length < 10 ||
    version < 2 ||
    version > 4 ||
    original[4] !== 0 ||
    original[5] !== 0
  ) {
    throw new UnsupportedTag();
  }
  const end = 10 + readSyncsafe(original.subarray(6, 10));
  if (end > original.length || original.toString("latin1", end, end + 3) === "ID3") {
    throw new UnsupportedTag();
  }
  const idLength = version === 2 ? 3 : 4;
  const frameHeaderSize = version === 2 ? 6 : 10;
  const targetId = frameIdFor(version);
  const frames: Buffer[] = [];
  let replaced = false;
  let cursor = 10;
  while (cursor < end && original[cursor] !== 0) {
    if (cursor + frameHeaderSize > end) throw new UnsupportedTag();
    const frameId = original.toString("latin1", cursor, cursor + idLength);
    if (!/^[A-Z0-9]+$/.test(frameId)) throw new UnsupportedTag();
    const size =
      version === 4
        ? readSyncsafe(original.subarray(cursor + 4, cursor + 8))
        : original.readUIntBE(cursor + idLength, version === 2 ? 3 : 4);
    const next = cursor + frameHeaderSize + size;
    if (!size || next > end) throw new UnsupportedTag();
    let updated: Buffer | null | undefined;
    if ((!replaced || allMatches) && frameId === targetId) {
      if (version !== 2 && original.readUInt16BE(cursor + 8) !== 0) throw new UnsupportedTag();
      updated = replace(original.subarray(cursor + frameHeaderSize, next), version);
    }
    if (updated !== undefined) replaced = true;
    if (updated !== null)
      frames.push(
        updated ? encodeFrame(targetId, version, updated) : original.subarray(cursor, next),
      );
    cursor = next;
  }
  if (!original.subarray(cursor, end).every((byte) => byte === 0)) throw new UnsupportedTag();
  if (!replaced) {
    const bytes = replace(undefined, version);
    if (bytes === undefined) throw new UnsupportedTag();
    if (bytes) frames.push(encodeFrame(targetId, version, bytes));
  }

  const frameBytes = frames.reduce((total, frame) => total + frame.length, 0);
  const paddingSize = Math.max(0, end - 10 - frameBytes);
  const header = Buffer.from(original.subarray(0, 10));
  writeSyncsafe(header, 6, frameBytes + paddingSize);
  return Buffer.concat([header, ...frames, Buffer.alloc(paddingSize), original.subarray(end)]);
}

export function withMp3Lyrics(original: Buffer, newTag: Buffer) {
  return withMp3Frame(
    original,
    (version) => (version === 2 ? "ULT" : "USLT"),
    (existing, version) => lyricsPayload(version, existing, newTag),
  );
}

function lyricsPayload(version: number, existing: Buffer | undefined, newTag: Buffer) {
  const payload = Buffer.from(newTag.subarray(20));
  // Keep the existing frame's language and descriptor by re-encoding its descriptor in UTF-16.
  let text = payload;
  if (existing) {
    if (existing.length < 5 || existing[0] > (version === 4 ? 3 : 1)) throw new UnsupportedTag();
    const encoding = existing[0];
    const width = encoding === 1 || encoding === 2 ? 2 : 1;
    let end = 4;
    while (end + width <= existing.length && existing.readUIntBE(end, width) !== 0) end += width;
    if (end + width > existing.length) throw new UnsupportedTag();
    const description = existing.subarray(4, end);
    const bigEndian =
      encoding === 2 || (encoding === 1 && description[0] === 254 && description[1] === 255);
    const codec = bigEndian ? "utf-16be" : encoding === 1 ? "utf-16le" : "utf-8";
    const label =
      encoding === 0
        ? description.toString("latin1")
        : new TextDecoder(codec, { fatal: true }).decode(description);
    existing.copy(payload, 1, 1, 4);
    const descriptor = Buffer.from("\ufeff" + label, "utf16le");
    text = Buffer.concat([
      payload.subarray(0, 4),
      descriptor,
      Buffer.alloc(2),
      payload.subarray(8),
    ]);
  }
  return text;
}

function encodeFrame(id: string, version: number, payload: Buffer) {
  const header = Buffer.alloc(version === 2 ? 6 : 10);
  header.write(id, "latin1");
  if (version === 2 && payload.length > 0xffffff) throw new UnsupportedTag();
  if (version === 4) writeSyncsafe(header, 4, payload.length);
  else header.writeUIntBE(payload.length, id.length, version === 2 ? 3 : 4);
  return Buffer.concat([header, payload]);
}

export async function replaceMp3Tag(
  filePath: string,
  revision: string,
  rewrite: (original: Buffer) => Buffer,
  verify: (
    metadata: Awaited<ReturnType<typeof readSongMetadata>>,
    staged: string,
  ) => boolean | Promise<boolean>,
) {
  const staged = path.join(path.dirname(filePath), `.melodesk-${randomUUID()}.tmp`);
  let created = false;
  try {
    const stats = await fs.lstat(filePath, { bigint: true });
    if (!stats.isFile() || revision !== fileRevision(stats)) return { status: "changed" } as const;
    await fs.access(filePath, constants.W_OK);
    const updated = rewrite(await fs.readFile(filePath));
    const handle = await fs.open(staged, "wx", Number(stats.mode & 0o777n));
    created = true;
    try {
      await handle.writeFile(updated);
      if (process.platform !== "win32") await handle.chmod(Number(stats.mode & 0o777n));
      await handle.sync();
    } finally {
      await handle.close();
    }
    const metadata = await readSongMetadata(staged);
    if (!(await verify(metadata, staged))) return { status: "unsupported-tag" } as const;
    if (revision !== fileRevision(await fs.lstat(filePath, { bigint: true }))) {
      return { status: "changed" } as const;
    }
    await fs.rename(staged, filePath);
    created = false;
    return { status: "saved", metadata } as const;
  } catch (error) {
    if (error instanceof UnsupportedTag) return { status: "unsupported-tag" } as const;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "changed" } as const;
    console.error("Failed to save MP3 tags:", error);
    return { status: "write-failed" } as const;
  } finally {
    if (created)
      await fs
        .unlink(staged)
        .catch((error) => console.error("Failed to clean up staged MP3:", error));
  }
}

export async function replaceMp3Lyrics(filePath: string, revision: string, text: string) {
  id3 ??= await importEsm<Id3>("node-id3");
  const tag = id3.default.create({ unsynchronisedLyrics: { language: "und", text } });
  return replaceMp3Tag(
    filePath,
    revision,
    (original) => withMp3Lyrics(original, tag),
    (metadata) => metadata.lyrics === text,
  );
}

const syncedHeader = Buffer.concat([
  Buffer.from([1, 0x75, 0x6e, 0x64, 2, 1]), // UTF-16, undetermined language, milliseconds, lyrics
  Buffer.from(`\ufeff${SYNCED_LYRICS_DESCRIPTOR}\0`, "utf16le"),
]);

export async function replaceMp3SyncedLyrics(
  filePath: string,
  revision: string,
  lines: TimedLyric[],
  plain?: string,
) {
  const entries = lines.flatMap(({ atMs, text }) => {
    const timestamp = Buffer.alloc(4);
    timestamp.writeUInt32BE(atMs);
    return [Buffer.from(`\ufeff\n${text}\0`, "utf16le"), timestamp];
  });
  const payload = Buffer.concat([syncedHeader, ...entries]);
  let plainTag: Buffer | undefined;
  if (plain !== undefined) {
    id3 ??= await importEsm<Id3>("node-id3");
    plainTag = id3.default.create({ unsynchronisedLyrics: { language: "und", text: plain } });
  }
  return replaceMp3Tag(
    filePath,
    revision,
    (original) => {
      const withSync = withMp3Frame(
        original,
        (version) => {
          if (version === 2) throw new UnsupportedTag();
          return "SYLT";
        },
        (existing) =>
          !existing || existing.subarray(0, syncedHeader.length).equals(syncedHeader)
            ? payload
            : undefined,
      );
      return plainTag ? withMp3Lyrics(withSync, plainTag) : withSync;
    },
    async (metadata, staged) => {
      const { syncedLyrics } = await readLyricsMetadata(staged);
      return (
        (plain === undefined || metadata.lyrics === plain) &&
        syncedLyrics?.length === lines.length &&
        lines.every(
          ({ atMs, text }, index) =>
            syncedLyrics[index].atMs === atMs && syncedLyrics[index].text === text,
        )
      );
    },
  );
}

// Edit only the fields exposed by Song Details so the MP3's timed frames are copied verbatim.
export function replaceMp3Details(filePath: string, revision: string, tags: TagEdits) {
  const frames = {
    title: "TIT2",
    artist: "TPE1",
    album: "TALB",
    genre: "TCON",
    year: "TYER",
  } as const;
  return replaceMp3Tag(
    filePath,
    revision,
    (original) => {
      let updated = original;
      for (const field of Object.keys(frames) as (keyof TagEdits)[]) {
        const value = tags[field];
        if (typeof value !== "string" || value.includes("\0")) continue;
        const payload = Buffer.concat([Buffer.from([1]), Buffer.from(`\ufeff${value}`, "utf16le")]);
        updated = withMp3Frame(
          updated,
          (version) => {
            if (version === 2) throw new UnsupportedTag();
            return field === "year" && version === 4 ? "TDRC" : frames[field];
          },
          () => payload,
        );
      }
      return updated;
    },
    () => true,
  );
}
