import { tagFormat } from "../../utils/mediaFormats";
import { replaceMp4Tags } from "../services/mp4Tags";
import { BrowserWindow, dialog, ipcMain } from "electron";
import fs from "fs/promises";
import path from "path";
import type {
  LrcImportResult,
  LyricsFetchResult,
  LyricsSaveResult,
  LyricsState,
} from "../../renderer/types";
import { getLyricsCooldown, lookupLyrics, normalizeLyricsText } from "../services/lyricsProvider";
import { findEditableTrack } from "../services/library/findEditableTrack";
import { readLyricsMetadata } from "../services/metadataService";
import { fileRevision, serializeTagWrite } from "../services/tagWrites";
import { replaceMp3Lyrics, replaceMp3SyncedLyrics } from "../services/mp3Lyrics";
import {
  MAX_LRC_BYTES,
  normalizeTimedLyrics,
  parseLrc,
  type TimedLyric,
} from "../../utils/syncedLyrics";

async function readTrack(input: unknown) {
  try {
    const track = await findEditableTrack(input);
    if (!track) return { status: "unsupported" } as const;
    const stats = await fs.lstat(track.path, { bigint: true });
    if (!stats.isFile()) return { status: "unsupported" } as const;
    const revision = fileRevision(stats);
    const tags = await readLyricsMetadata(track.path);
    if (!tags.isMp3 && !tags.isMp4) return { status: "unsupported" } as const;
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
  lyrics: { text: string } | { lines: TimedLyric[]; plain?: string },
): Promise<LyricsSaveResult> {
  return serializeTagWrite(track.path, async () => {
    try {
      if (!(await findEditableTrack(track.path))) return { status: "unsupported" };
      const result =
        tagFormat(track.path) === "mp4"
          ? await replaceMp4Tags(
              track.path,
              revision,
              "lines" in lyrics
                ? { lines: lyrics.lines, lyrics: lyrics.plain }
                : { lyrics: lyrics.text },
            )
          : "lines" in lyrics
            ? await replaceMp3SyncedLyrics(track.path, revision, lyrics.lines, lyrics.plain)
            : await replaceMp3Lyrics(track.path, revision, lyrics.text);
      if (result.status !== "saved") return result;
      return {
        status: "saved",
        track: { ...track, metadata: result.metadata },
        ...("lines" in lyrics ? { synced: true } : {}),
      };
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
      syncedLyrics: result.tags.syncedLyrics,
      hasSyncedLyrics: result.tags.hasSyncedLyrics,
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
      const candidate = lookup.candidate;
      if (candidate.syncedLyrics) {
        if (tags.hasSyncedLyrics) return { status: "review", candidates: [candidate] };
        return save(track, result.revision, {
          lines: candidate.syncedLyrics,
          plain: tags.lyrics.trim() ? undefined : candidate.text,
        });
      }
      if (tags.hasLyrics) return { status: "review", candidates: [candidate] };
      return candidate.text === undefined
        ? { status: "no-plain-lyrics" }
        : save(track, result.revision, { text: candidate.text });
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
      return save(result.track, result.revision, { text });
    },
  );

  ipcMain.handle("import-lrc", async ({ sender }): Promise<LrcImportResult> => {
    try {
      const owner = BrowserWindow.fromWebContents(sender);
      if (!owner) return { status: "cancelled" };
      const { canceled, filePaths } = await dialog.showOpenDialog(owner, {
        title: "Import Synced Lyrics",
        properties: ["openFile"],
        filters: [{ name: "LRC lyrics", extensions: ["lrc"] }],
      });
      const [file] = filePaths;
      if (canceled || !file || sender.isDestroyed()) return { status: "cancelled" };
      if (path.extname(file).toLowerCase() !== ".lrc") return { status: "invalid-lrc" };
      const input = await fs.open(file, "r");
      try {
        const stats = await input.stat();
        if (!stats.isFile() || stats.size > MAX_LRC_BYTES) return { status: "invalid-lrc" };
        const buffer = Buffer.alloc(MAX_LRC_BYTES + 1);
        let length = 0;
        while (length < buffer.length) {
          const { bytesRead } = await input.read(buffer, length, buffer.length - length, length);
          if (!bytesRead) break;
          length += bytesRead;
        }
        if (length > MAX_LRC_BYTES) return { status: "invalid-lrc" };
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, length));
        } catch {
          return { status: "invalid-lrc" };
        }
        const lines = parseLrc(text);
        return lines ? { status: "preview", lines } : { status: "invalid-lrc" };
      } finally {
        await input.close();
      }
    } catch (error) {
      console.error("Couldn't import LRC:", error);
      return { status: "read-failed" };
    }
  });

  ipcMain.handle(
    "save-synced-lyrics",
    async (
      _event,
      filePath: unknown,
      revision: unknown,
      input: unknown,
      plain?: unknown,
    ): Promise<LyricsSaveResult> => {
      const lines = normalizeTimedLyrics(input);
      if (!lines) return { status: "invalid-lrc" };
      const result = await readTrack(filePath);
      if (result.status !== "ready") return result;
      if (result.revision !== revision) return { status: "changed" };
      return save(result.track, result.revision, {
        lines,
        plain: result.tags.lyrics.trim() ? undefined : normalizeLyricsText(plain),
      });
    },
  );
}
