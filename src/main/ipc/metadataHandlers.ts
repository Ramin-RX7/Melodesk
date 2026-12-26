import { tagFormat } from "../../utils/mediaFormats";
import { ipcMain } from "electron";
import { replaceMp4Tags } from "../services/mp4Tags";
import { findEditableTrack } from "../services/library/findEditableTrack";
import fs from "fs/promises";
import path from "path";

import { TagEdits } from "../../renderer/types";

import { isMediaFile } from "../services/library/mediaUtils";
import { importEsm } from "../services/esmImport";
import { readLyricsMetadata, readSongMetadata } from "../services/metadataService";
import { getCache } from "../services/cacheService";
import { hashPath } from "../services/hashUtil";
import { fileRevision, serializeTagWrite } from "../services/tagWrites";
import { replaceMp3Details } from "../services/mp3Lyrics";
import { getBulkTagTracks, saveBulkTags } from "../services/bulkTags";

// A library song keeps its id after being moved, so it's taken from the cache when known.
const songId = (filePath: string) => getCache()[hashPath(filePath)]?.hash ?? hashPath(filePath);

export function registerMetadataHandlers() {
  ipcMain.handle("get-bulk-tag-tracks", (_event, paths: unknown) => getBulkTagTracks(paths));
  ipcMain.handle("save-bulk-tags", (_event, targets: unknown, edits: unknown) =>
    saveBulkTags(targets, edits),
  );
  ipcMain.handle("get-metadata", async (_event, filePath: string) => {
    const isMedia = isMediaFile(filePath);
    if (!isMedia) return null;

    try {
      const metadata = await readSongMetadata(filePath);
      const { mtimeMs } = await fs.stat(filePath);

      return {
        name: path.basename(filePath),
        path: filePath,
        isDirectory: false,
        isMedia: true,
        hash: songId(filePath),
        mtime: mtimeMs,
        metadata,
      };
    } catch (err) {
      if (tagFormat(filePath) === "mp4") return null;
      console.error(`Failed to parse metadata for ${filePath}:`, err);
      return {
        name: path.basename(filePath),
        path: filePath,
        isDirectory: false,
        isMedia: true,
        hash: songId(filePath),
      };
    }
  });

  // node-id3 is ESM-only (importEsm); this is the part used here.
  let nodeId3Module: {
    default: { update: (tags: TagEdits, file: string) => true | Error };
  } | null = null;

  // Resolve the writer from the cached path before touching the file.
  ipcMain.handle("write-metadata", async (_event, filePath: string, tags: TagEdits) => {
    const track = typeof filePath === "string" ? getCache()[hashPath(filePath)] : undefined;
    if (
      typeof filePath !== "string" ||
      !tagFormat(filePath) ||
      !track ||
      tagFormat(track.path) !== tagFormat(filePath)
    ) {
      console.error(
        `Refused to write tags to a file that isn't editable in the library: ${filePath}`,
      );
      return false;
    }
    try {
      return await serializeTagWrite(track.path, async () => {
        const revision = fileRevision(await fs.lstat(track.path, { bigint: true }));
        if (tagFormat(track.path) === "mp4") {
          if (!(await findEditableTrack(track.path))) return false;
          const original = await readSongMetadata(track.path);
          const display = {
            title: original.title ?? "",
            artist: original.artists?.join(", ") || original.artist || "",
            album: original.album ?? "",
            genre: original.genre?.join(", ") ?? "",
            year: original.year?.toString() ?? "",
          };
          const changed: TagEdits = {};
          for (const field of Object.keys(display) as (keyof TagEdits)[]) {
            const value = tags[field];
            if (value !== undefined && value !== display[field]) changed[field] = value;
          }
          if (!Object.keys(changed).length) return true;
          return (await replaceMp4Tags(track.path, revision, changed)).status === "saved";
        }
        const lyrics = await readLyricsMetadata(track.path);
        if (lyrics.hasSyncedLyrics && lyrics.isMp3) {
          return (await replaceMp3Details(track.path, revision, tags)).status === "saved";
        }
        nodeId3Module ??= await importEsm("node-id3");
        return nodeId3Module!.default.update(tags, track.path) === true;
      });
    } catch (error) {
      console.error("Failed to write metadata:", error);
      return false;
    }
  });
}
