import { ipcMain } from "electron";
import fs from "fs/promises";
import path from "path";
import type { LyricsFetchResult, LyricsSaveResult, LyricsState } from "../../renderer/types";
import { getCache } from "../services/cacheService";
import { getConfig } from "../services/configService";
import { hashPath } from "../services/hashUtil";
import { isSameOrInside, isSamePath } from "../services/library/libraryPaths";
import { getLyricsCooldown, lookupLyrics, normalizeLyricsText } from "../services/lyricsProvider";
import { readLyricsMetadata } from "../services/metadataService";
import { fileRevision, replaceMp3Lyrics, serializeTagWrite } from "../services/mp3Lyrics";

async function findTrack(input: unknown) {
  if (typeof input !== "string" || !path.isAbsolute(input) || input.includes("\0")) return;
  const track = getCache()[hashPath(input)];
  if (!track?.isMedia || path.extname(track.path).toLowerCase() !== ".mp3") return;
  const roots = getConfig().libraryPaths.filter((root) => isSameOrInside(track.path, root));
  if (!roots.length) return;
  const realPath = await fs.realpath(track.path);
  for (const root of roots) {
    const realRoot = await fs.realpath(root);
    // A configured folder may itself be a link. The song must still be at the corresponding
    // location inside that folder, without a symlink redirecting it to a different file.
    if (isSamePath(realPath, path.join(realRoot, path.relative(root, track.path)))) return track;
  }
}

async function readTrack(input: unknown) {
  try {
    const track = await findTrack(input);
    if (!track) return { status: "unsupported" } as const;
    const stats = await fs.lstat(track.path, { bigint: true });
    if (!stats.isFile()) return { status: "unsupported" } as const;
    const revision = fileRevision(stats);
    const tags = await readLyricsMetadata(track.path);
    if (!tags.isMp3) return { status: "unsupported" } as const;
    if (revision !== fileRevision(await fs.lstat(track.path, { bigint: true }))) {
      return { status: "changed" } as const;
    }
    return { status: "ready", track, revision, tags } as const;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "changed" } as const;
    console.error("Failed to read lyrics metadata:", error);
    return { status: "read-failed" } as const;
  }
}

type ReadyTrack = Extract<Awaited<ReturnType<typeof readTrack>>, { status: "ready" }>;

async function save(
  track: ReadyTrack["track"],
  revision: string,
  text: string,
): Promise<LyricsSaveResult> {
  return serializeTagWrite(track.path, async () => {
    try {
      if (!(await findTrack(track.path))) return { status: "unsupported" };
      const result = await replaceMp3Lyrics(track.path, revision, text);
      if (result.status !== "saved") return result;
      return { status: "saved", track: { ...track, metadata: result.metadata } };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { status: "changed" };
      console.error("Failed to write lyrics metadata:", error);
      return { status: "write-failed" };
    }
  });
}

export function registerLyricsHandlers() {
  ipcMain.handle("get-lyrics-state", async (_event, filePath: unknown): Promise<LyricsState> => {
    const result = await readTrack(filePath);
    if (result.status !== "ready") return result;
    return {
      status: "ready",
      revision: result.revision,
      lyrics: result.tags.lyrics,
      cooldown: getLyricsCooldown(),
    };
  });

  ipcMain.handle(
    "fetch-lyrics",
    async (_event, filePath: unknown, revision: unknown): Promise<LyricsFetchResult> => {
      const result = await readTrack(filePath);
      if (result.status !== "ready") return result;
      if (result.revision !== revision) return { status: "changed" };
      const { track, tags } = result;
      const lookup = await lookupLyrics(tags, path.parse(track.path).name);
      if (lookup.status !== "match") return lookup;
      if (tags.hasLyrics) return { status: "review", candidates: [lookup.candidate] };
      return save(track, result.revision, lookup.candidate.text);
    },
  );

  ipcMain.handle(
    "save-lyrics",
    async (
      _event,
      filePath: unknown,
      revision: unknown,
      input: unknown,
    ): Promise<LyricsSaveResult> => {
      const text = normalizeLyricsText(input);
      if (!text) return { status: "invalid-text" };
      const result = await readTrack(filePath);
      if (result.status !== "ready") return result;
      if (result.revision !== revision) return { status: "changed" };
      return save(result.track, result.revision, text);
    },
  );
}
