import { tagFormat } from "../../utils/mediaFormats";
import { replaceMp4Tags } from "./mp4Tags";
import fs from "fs/promises";
import path from "path";
import type {
  BulkTagField,
  BulkTagResult,
  BulkTagTarget,
  BulkTagTrack,
} from "../../types/bulkTags";
import { bulkTagChanges, normalizeBulkTagEdits } from "../../utils/bulkTags";
import { hashPath } from "./hashUtil";
import { findEditableTrack } from "./library/findEditableTrack";
import { updateLibrary } from "./library/libraryUpdater";
import { readEditableTags } from "./metadataService";
import { fileRevision, serializeTagWrite } from "./tagWrites";
import { replaceMp3Tag, withMp3Frame } from "./mp3Lyrics";

const frames: Record<BulkTagField, readonly [string, string, string]> = {
  artist: ["TP1", "TPE1", "TPE1"],
  albumArtist: ["TP2", "TPE2", "TPE2"],
  album: ["TAL", "TALB", "TALB"],
  genre: ["TCO", "TCON", "TCON"],
  year: ["TYE", "TYER", "TDRC"],
};

const id3v1Fields = {
  artist: [33, 63],
  albumArtist: undefined,
  album: [63, 93],
  genre: [127, 128],
  year: [93, 97],
} as const;

function rewriteTags(original: Buffer, changes: ReturnType<typeof bulkTagChanges>) {
  let updated = original;
  for (const { field, after } of changes) {
    let valueForFirstFrame = after
      ? Buffer.concat([Buffer.from([1]), Buffer.from(`\ufeff${after}`, "utf16le")])
      : null;
    updated = withMp3Frame(
      updated,
      (version) => frames[field][version - 2],
      () => {
        const first = valueForFirstFrame;
        valueForFirstFrame = null;
        return first;
      },
      true,
    );
    if (field === "year" && updated[3] >= 3 && updated.toString("latin1", 0, 3) === "ID3") {
      updated = withMp3Frame(
        updated,
        (version) => (version === 4 ? "TYER" : "TDRC"),
        () => null,
        true,
      );
    }
    // ID3v1 remains a fallback when a reader can't find the field in ID3v2.
    const legacy = id3v1Fields[field];
    const start = updated.length - 128;
    if (!after && legacy && start >= 0 && updated.toString("latin1", start, start + 3) === "TAG") {
      if (updated === original) updated = Buffer.from(original);
      updated.fill(field === "genre" ? 255 : 0, start + legacy[0], start + legacy[1]);
    }
  }
  return updated;
}

async function readTrack(file: string): Promise<BulkTagTrack> {
  if (!tagFormat(file)) return { path: file, status: "unsupported" };
  try {
    const track = await findEditableTrack(file);
    if (!track) return { path: file, status: "unavailable" };
    const stat = await fs.lstat(track.path, { bigint: true });
    if (!stat.isFile()) return { path: file, status: "unavailable" };
    const revision = fileRevision(stat);
    const values = await readEditableTags(track.path);
    if (!values) return { path: file, status: "unsupported" };
    if (revision !== fileRevision(await fs.lstat(track.path, { bigint: true })))
      return { path: file, status: "unavailable" };
    return { path: file, status: "ready", revision, values };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      return { path: file, status: "unavailable" };
    return { path: file, status: "read-failed" };
  }
}

function uniqueFiles<T>(input: unknown[], getPath: (item: T) => string) {
  const files = new Map<string, T>();
  for (const item of input as T[]) {
    const file = getPath(item);
    if (typeof file !== "string" || !path.isAbsolute(file) || file.includes("\0")) continue;
    const key = hashPath(file);
    if (!files.has(key)) files.set(key, item);
  }
  return [...files.values()];
}

export async function getBulkTagTracks(input: unknown): Promise<BulkTagTrack[]> {
  if (!Array.isArray(input)) return [];
  const tracks: BulkTagTrack[] = [];
  for (const file of uniqueFiles<string>(input, (value) => value))
    tracks.push(await readTrack(file));
  return tracks;
}

export async function saveBulkTags(
  input: unknown,
  rawEdits: unknown,
): Promise<BulkTagResult[] | null> {
  const edits = normalizeBulkTagEdits(rawEdits);
  if (!edits || !Object.keys(edits).length || !Array.isArray(input)) return null;
  const targets = uniqueFiles<BulkTagTarget>(input, (target) => target?.path);
  const results: BulkTagResult[] = [];
  const saved: string[] = [];
  for (const target of targets) {
    const { path: file, revision } = target;
    let status: BulkTagResult["status"];
    try {
      const track = await findEditableTrack(file);
      if (!track || typeof revision !== "string") {
        results.push({ path: file, status: "changed" });
        continue;
      }
      status = await serializeTagWrite(track.path, async () => {
        const current = await readTrack(track.path);
        if (current.status !== "ready" || current.revision !== revision) return "changed";
        const changes = bulkTagChanges(current.values, edits);
        if (!changes.length) return "unchanged";
        const result =
          tagFormat(track.path) === "mp4"
            ? await replaceMp4Tags(
                track.path,
                revision,
                Object.fromEntries(changes.map(({ field, after }) => [field, after])),
              )
            : await replaceMp3Tag(
                track.path,
                revision,
                (original) => rewriteTags(original, changes),
                async (_metadata, staged) => {
                  const values = await readEditableTags(staged);
                  return (
                    !!values && changes.every(({ field, after }) => (values[field] ?? "") === after)
                  );
                },
              );
        if (result.status === "saved") saved.push(track.path);
        return result.status;
      });
    } catch (error) {
      status = (error as NodeJS.ErrnoException).code === "ENOENT" ? "changed" : "write-failed";
    }
    results.push({ path: file, status });
  }
  if (saved.length) void updateLibrary(saved);
  return results;
}
