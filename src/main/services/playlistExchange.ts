import { randomUUID } from "crypto";
import { rename, rm, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

import type { FileItem } from "../../renderer/types";
import { getCache } from "./cacheService";
import { getConfig } from "./configService";
import { isSameOrInside } from "./library/libraryPaths";

export const isPlaylistExtension = (extension: string) => [".m3u", ".m3u8"].includes(extension);

export function parsePlaylist(bytes: Uint8Array, extension: string) {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    if (extension !== ".m3u") return { status: "encoding" } as const;
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.some((line) => /^\s*#EXT-X-/i.test(line))) return { status: "hls" } as const;
  return {
    status: "parsed",
    entries: lines.filter((line) => line.trim() && !line.trimStart().startsWith("#")),
  } as const;
}

function resolveEntry(entry: string, directory: string): string | undefined {
  if (entry.includes("\0")) return;
  if (/^file:\/\//i.test(entry)) {
    try {
      return fileURLToPath(entry);
    } catch {
      return;
    }
  }
  if (/^[a-z]:/i.test(entry)) {
    if (process.platform !== "win32" || !path.isAbsolute(entry)) return;
  } else if (/^[a-z][a-z\d+.-]*:/i.test(entry)) {
    return;
  } else if (/^[\\/]{2}/.test(entry) && process.platform !== "win32") {
    return;
  }
  return path.resolve(directory, entry);
}

function pathKey(filePath: string) {
  const normalized = path.normalize(filePath);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function getIndexedTracks() {
  const roots = getConfig().libraryPaths;
  const tracks = new Map<string, FileItem>();
  for (const track of Object.values(getCache())) {
    if (
      track.isMedia &&
      !track.isDirectory &&
      roots.some((root) => isSameOrInside(track.path, root))
    ) {
      tracks.set(pathKey(track.path), track);
    }
  }
  return tracks;
}

export function matchImportEntries(entries: string[], playlistFile: string) {
  const index = getIndexedTracks();
  const directory = path.dirname(playlistFile);
  const songs: string[] = [];
  const skipped: string[] = [];
  for (const entry of entries) {
    const candidates = entry === entry.trim() ? [entry] : [entry, entry.trim()];
    if (path.sep === "/" && entry.includes("\\")) {
      candidates.push(...candidates.map((candidate) => candidate.replace(/\\/g, "/")));
    }
    const track = candidates
      .map((candidate) => resolveEntry(candidate, directory))
      .map((file) => (file === undefined ? undefined : index.get(pathKey(file))))
      .find((match) => match !== undefined);
    if (track === undefined) skipped.push(entry);
    else songs.push(track.path);
  }
  return { songs, skipped };
}

export function getExportTracks(paths: string[]) {
  const index = getIndexedTracks();
  const tracks: FileItem[] = [];
  for (const file of paths) {
    const track = index.get(pathKey(file));
    if (track && !/[\r\n]/.test(track.path)) tracks.push(track);
  }
  return tracks;
}

export function suggestExportName(name: string) {
  let stem = name
    .trim()
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, "_")
    .replace(/[. ]+$/, "");
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(stem)) stem = `_${stem}`;
  return `${stem || "Playlist"}.m3u8`;
}

export function relativeTrackPaths(destination: string, tracks: FileItem[], paths = path) {
  const directory = paths.dirname(destination);
  if (paths.sep === "\\") {
    const root = paths.parse(directory).root.toLowerCase();
    if (tracks.some((track) => paths.parse(track.path).root.toLowerCase() !== root)) return null;
  }
  const entries = tracks.map(({ path: track }) => paths.relative(directory, track));
  if (entries.some((entry) => paths.isAbsolute(entry))) return null;
  return entries.map((entry) => {
    const relative = entry.split(paths.sep).join("/");
    return relative.startsWith("../") ? relative : `./${relative}`;
  });
}

export function formatPlaylist(tracks: FileItem[], entries: string[]) {
  const lines = ["#EXTM3U"];
  tracks.forEach(({ name, metadata }, index) => {
    const duration = metadata?.duration;
    const seconds =
      duration !== undefined && Number.isFinite(duration) && duration >= 0
        ? Math.round(duration)
        : -1;
    const title = (metadata?.title || name).replace(/[\r\n]/g, " ");
    lines.push(`#EXTINF:${seconds},${title}`, entries[index]);
  });
  return `${lines.join("\n")}\n`;
}

export async function writePlaylistExport(destination: string, content: string) {
  const temporary = path.join(path.dirname(destination), `.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, content, { encoding: "utf-8", flag: "wx" });
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}
