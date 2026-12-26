import { atom, child, children, type, inspectMp4, maxMovieBytes, requireSafe } from "./mp4Boxes";
import fs from "fs/promises";

import { constants, createReadStream } from "fs";
import { createHash, randomUUID } from "crypto";
import path from "path";
import type { TagEdits } from "../../renderer/types";
import type { TimedLyric } from "../../utils/syncedLyrics";
import type { CoverImage } from "./mp3Cover";
import { fileRevision, UnsupportedTag } from "./tagWrites";

import { readLyricsMetadata, readSongMetadata } from "./metadataService";

const atomNames = {
  title: "\xa9nam",
  artist: "\xa9ART",
  albumArtist: "aART",
  album: "\xa9alb",
  genre: "\xa9gen",
  year: "\xa9day",
  lyrics: "\xa9lyr",
};
type Changes = TagEdits & {
  albumArtist?: string;
  lyrics?: string;
  lines?: TimedLyric[];
  cover?: CoverImage;
};
function updateMovie(movie: Buffer, changes: Changes) {
  const user = child(movie, "udta") ?? atom("udta");
  const meta =
    child(user, "meta") ??
    atom(
      "meta",
      Buffer.alloc(4),
      atom("hdlr", Buffer.alloc(8), Buffer.from("mdirappl"), Buffer.alloc(9)),
    );
  const handler = child(meta, "hdlr", 12);
  requireSafe(!handler || handler.toString("latin1", 16, 20) === "mdir");
  const list = child(meta, "ilst", 12) ?? atom("ilst");
  // A second metadata list could shadow the one being edited.
  requireSafe(!child(movie, "meta"));
  const edits = new Map<string, Buffer>();
  const data = (kind: number, bytes: Buffer) =>
    atom("data", Buffer.from([0, 0, 0, kind, 0, 0, 0, 0]), bytes);
  for (const [field, name] of Object.entries(atomNames)) {
    const value = changes[field as keyof typeof atomNames];
    if (value === undefined) continue;
    requireSafe(
      typeof value === "string" && !value.includes("\0") && Buffer.byteLength(value) <= 65536,
    );
    edits.set(name, value ? atom(name, data(1, Buffer.from(value))) : Buffer.alloc(0));
    if (field === "genre") edits.set("gnre", Buffer.alloc(0));
  }
  if (changes.cover) {
    const current = child(list, "covr");
    const extra = current ? children(current).slice(1) : [];
    edits.set(
      "covr",
      atom(
        "covr",
        data(changes.cover.mime === "image/png" ? 14 : 13, changes.cover.bytes),
        ...extra,
      ),
    );
  }
  if (changes.lines) {
    const lrc = changes.lines
      .map(
        ({ atMs, text }) =>
          "[" +
          String(Math.floor(atMs / 60000)).padStart(2, "0") +
          ":" +
          String(Math.floor(atMs / 1000) % 60).padStart(2, "0") +
          "." +
          String(atMs % 1000).padStart(3, "0") +
          "]" +
          text,
      )
      .join("\n");
    edits.set(
      "timing",
      atom(
        "----",
        atom("mean", Buffer.alloc(4), Buffer.from("com.melodesk")),
        atom("name", Buffer.alloc(4), Buffer.from("SYNCEDLYRICS")),
        data(1, Buffer.from(lrc)),
      ),
    );
  }
  const kept = children(list).filter((item) => {
    if (type(item) !== "----") return !edits.has(type(item));
    return (
      !edits.has("timing") ||
      child(item, "mean")?.toString("utf8", 12) !== "com.melodesk" ||
      child(item, "name")?.toString("utf8", 12) !== "SYNCEDLYRICS"
    );
  });
  // Only rebuild ancestors of the edited list. Keep the order of every
  // existing child, especially Apple freeform tags and chapter references.
  const replace = (parent: Buffer, next: Buffer, start = 8) => {
    const boxes = children(parent, start);
    const index = boxes.findIndex((box) => type(box) === type(next));
    boxes[index === -1 ? boxes.length : index] = next;
    return atom(type(parent), parent.subarray(8, start), ...boxes);
  };
  return replace(movie, replace(user, replace(meta, atom("ilst", ...kept, ...edits.values()), 12)));
}

async function digest(file: string, start: number, end: number) {
  const hash = createHash("sha256");
  if (end > start)
    for await (const chunk of createReadStream(file, { start, end: end - 1 })) hash.update(chunk);
  return hash.digest("hex");
}

export async function replaceMp4Tags(file: string, revision: string, changes: Changes) {
  const staged = path.join(path.dirname(file), ".melodesk-" + randomUUID() + ".tmp");
  let created = false;
  try {
    const stat = await fs.lstat(file, { bigint: true });
    if (!stat.isFile() || fileRevision(stat) !== revision) return { status: "changed" } as const;
    await fs.access(file, constants.W_OK);
    const { movie, position, size, fragmented, streams } = await inspectMp4(file);
    requireSafe(!fragmented && !streams.some((s) => s.codec === "encv" || s.codec === "enca"));
    const updated = updateMovie(movie, changes);
    requireSafe(updated.length <= maxMovieBytes);
    await fs.copyFile(file, staged, constants.COPYFILE_EXCL);
    created = true;
    const output = await fs.open(staged, "r+");
    const end = position + movie.length;
    try {
      // Keep every sample offset valid, even for fast-start files. Retire the old
      // movie box as padding when media follows it and put the new index at EOF.
      if (end !== size) {
        const padding = atom("free", Buffer.alloc(movie.length - 8));
        requireSafe(
          (await output.write(padding, 0, padding.length, position)).bytesWritten ===
            padding.length,
        );
      }
      const destination = end === size ? position : size;
      const { bytesWritten } = await output.write(updated, 0, updated.length, destination);
      requireSafe(bytesWritten === updated.length);
      await output.truncate(destination + updated.length);
      await output.sync();
    } finally {
      await output.close();
    }
    const checked = await inspectMp4(staged);
    requireSafe(checked.movie.equals(updated));
    for (const [start, stop] of [
      [0, position],
      [end, size],
    ]) {
      requireSafe((await digest(file, start, stop)) === (await digest(staged, start, stop)));
    }
    const metadata = await readSongMetadata(staged, true);
    if (changes.lines) {
      const verified = await readLyricsMetadata(staged);
      const expected = changes.lines;
      requireSafe(
        verified.syncedLyrics?.length === expected.length &&
          verified.syncedLyrics.every(
            (line, index) =>
              line.atMs === expected[index].atMs && line.text === expected[index].text,
          ),
      );
    }
    if (changes.lyrics !== undefined) requireSafe((metadata.lyrics ?? "") === changes.lyrics);
    if (fileRevision(await fs.lstat(file, { bigint: true })) !== revision)
      return { status: "changed" } as const;
    await fs.rename(staged, file);
    created = false;
    return { status: "saved", metadata } as const;
  } catch (error) {
    if (error instanceof UnsupportedTag) return { status: "unsupported-tag" } as const;
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "changed" } as const;
    console.error("MP4 edit failed", error);
    return { status: "write-failed" } as const;
  } finally {
    if (created) await fs.unlink(staged).catch(console.error);
  }
}
