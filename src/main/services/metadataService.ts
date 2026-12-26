import { tagFormat } from "../../utils/mediaFormats";
import { inspectMp4 } from "./mp4Boxes";
import { parseLrc } from "../../utils/syncedLyrics";
import fs from "fs";
import path from "path";

import { FileItem } from "../../renderer/types";
import { readTrackReplayGain } from "../../utils/replayGain";
import { normalizeTimedLyrics, type TimedLyric } from "../../utils/syncedLyrics";
import { ART_CACHE_DIR, contentHash } from "./artCacheService";
import { importEsm } from "./esmImport";

// music-metadata is ESM-only (importEsm); these are the parts of its result that are read here.
export interface ParsedAudio {
  native?: Record<string, { id: string; value?: unknown }[]>;
  common: {
    title?: string;
    artist?: string;
    artists?: string[];
    albumartist?: string;
    albumartists?: string[];
    album?: string;
    genre?: string[];
    year?: number;
    date?: string;
    track?: { no: number | null };
    bpm?: number;
    lyrics?: (string | { text?: string; syncText?: unknown[] })[] | string;
    picture?: { data: Uint8Array; format: string; type?: string }[];
  };
  format: {
    duration?: number;
    codec?: string;
    container?: string;
    bitrate?: number;
    numberOfChannels?: number;
  };
}

type MusicMetadata = {
  parseFile: (filePath: string, options?: { skipCovers: boolean }) => Promise<ParsedAudio>;
};
let musicMetadata: MusicMetadata | null = null;

// Named after the image itself (see artCacheService), so the file is only written once.
export const saveArt = (buffer: Buffer, format: string): string | undefined => {
  try {
    const subtype = format.toLowerCase().split("/")[1];
    const ext = subtype && /^[a-z0-9]+$/.test(subtype) ? subtype : "jpg";
    const artPath = path.join(ART_CACHE_DIR, `${contentHash(buffer)}.${ext}`);

    if (!fs.existsSync(artPath)) {
      fs.writeFileSync(artPath, buffer);
    }
    return artPath;
  } catch (err) {
    console.error("Failed to save art:", err);
    return undefined;
  }
};

export const splitArtists = (value: string): string[] => {
  return value
    .split(/[,;&/]|\s+feat\.?\s+|\s+ft\.?\s+/i)
    .map((a) => a.trim())
    .filter(Boolean);
};

export const getArtists = (metadata: ParsedAudio): string[] => {
  const artistSet = new Set<string>();

  // Main artists
  if (Array.isArray(metadata.common.artists)) {
    metadata.common.artists.forEach((a: string) => {
      splitArtists(a).forEach((x) => artistSet.add(x));
    });
  }

  // Single artist string fallback
  if (metadata.common.artist) {
    splitArtists(metadata.common.artist).forEach((x) => artistSet.add(x));
  }

  // Album artists
  if (Array.isArray(metadata.common.albumartists)) {
    metadata.common.albumartists.forEach((a: string) => {
      splitArtists(a).forEach((x) => artistSet.add(x));
    });
  }

  // Single album artist fallback
  if (metadata.common.albumartist) {
    splitArtists(metadata.common.albumartist).forEach((x) => artistSet.add(x));
  }

  return Array.from(artistSet);
};

type SongMetadata = NonNullable<FileItem["metadata"]>;

const firstLyrics = (lyrics: ParsedAudio["common"]["lyrics"]): string | undefined => {
  if (!lyrics || typeof lyrics === "string") return lyrics || undefined;
  return lyrics
    .map((entry) =>
      typeof entry === "string" ? entry : entry.syncText?.length ? undefined : entry.text,
    )
    .find(Boolean);
};

const id3Frames = (metadata: ParsedAudio) =>
  Object.entries(metadata.native ?? {})
    .filter(([type]) => type.startsWith("ID3v2."))
    .flatMap(([, frames]) => frames);

const lyricsOf = (metadata: ParsedAudio) => {
  const nativeLyrics = id3Frames(metadata).find(({ id }) => id === "USLT" || id === "ULT");
  // The reader exposes ID3v2.2 ULT in native tags only. Prefer the same unsynced frame the
  // editor updates even when a file also has synced lyrics or multiple languages.
  const value = nativeLyrics?.value;
  if (typeof value === "object" && value && "text" in value && typeof value.text === "string") {
    return value.text;
  }
  return firstLyrics(metadata.common.lyrics);
};

export const SYNCED_LYRICS_DESCRIPTOR = "MeloDesk";

function decodeSyncedLyrics(input: unknown, managed: boolean): TimedLyric[] | undefined {
  if (!input || typeof input !== "object") return;
  const { contentType, timeStampFormat, syncText } = input as Record<string, unknown>;
  if (contentType !== 1 || timeStampFormat !== 2 || !Array.isArray(syncText)) return;
  const segments: TimedLyric[] = [];
  for (const entry of syncText) {
    if (!entry || typeof entry.text !== "string" || typeof entry.timestamp !== "number") return;
    segments.push({ atMs: entry.timestamp, text: entry.text });
  }
  if (managed || !segments.some(({ text }) => text.startsWith("\n"))) {
    return normalizeTimedLyrics(segments);
  }
  const lines: TimedLyric[] = [];
  // SYLT also permits syllable entries. A leading newline starts a new line in that format.
  for (const segment of segments) {
    const last = lines[lines.length - 1];
    if (!last || segment.text.startsWith("\n")) lines.push({ ...segment });
    else last.text += segment.text;
  }
  return normalizeTimedLyrics(lines);
}

function readSyncedLyrics(metadata: ParsedAudio) {
  const timing = Object.values(metadata.native ?? {})
    .flat()
    .find(({ id }) => id === "----:com.melodesk:SYNCEDLYRICS");
  if (timing) return { syncedLyrics: parseLrc(timing.value), hasSyncedLyrics: true };
  let first: TimedLyric[] | undefined;
  let hasSyncedLyrics = false;
  for (const { id, value } of id3Frames(metadata)) {
    if (id !== "SYLT" && id !== "SLT") continue;
    // A readable non-lyrics SYLT frame can hold subtitles or events and is unrelated.
    if (value && typeof value === "object" && "contentType" in value && value.contentType !== 1)
      continue;
    hasSyncedLyrics = true;
    const managed =
      !!value &&
      typeof value === "object" &&
      "descriptor" in value &&
      value.descriptor === SYNCED_LYRICS_DESCRIPTOR &&
      "language" in value &&
      value.language === "und";
    const lines = decodeSyncedLyrics(value, managed);
    if (managed && lines) return { syncedLyrics: lines, hasSyncedLyrics };
    first ??= lines;
  }
  return { syncedLyrics: first, hasSyncedLyrics };
}

export const extractMetadata = (
  metadata: ParsedAudio,
  fullPath: string,
  artPath?: string,
): SongMetadata => {
  const stats = fs.statSync(fullPath);
  return {
    title: metadata.common.title,
    artist: metadata.common.artist,
    albumArtist: metadata.common.albumartist,
    artists: getArtists(metadata),
    album: metadata.common.album,
    genre: metadata.common.genre,
    duration: metadata.format.duration,
    channels: metadata.format.numberOfChannels,
    picture: artPath,
    year:
      metadata.common.year ||
      (metadata.common.date ? parseInt(metadata.common.date.substring(0, 4)) : undefined),
    // music-metadata reports a missing track number as null.
    trackNumber: metadata.common.track?.no ?? undefined,
    fileSize: stats.size,
    format: metadata.format.codec || metadata.format.container,
    bitrate: metadata.format.bitrate,
    bpm: metadata.common.bpm,
    lyrics: lyricsOf(metadata),
    hasSyncedLyrics:
      Object.values(metadata.native ?? {}).some((tags) =>
        tags.some((tag) => tag.id === "----:com.melodesk:SYNCEDLYRICS"),
      ) ||
      id3Frames(metadata).some(
        ({ id, value }) =>
          (id === "SYLT" || id === "SLT") &&
          !!value &&
          typeof value === "object" &&
          "contentType" in value &&
          value.contentType === 1,
      ),
    replayGain: readTrackReplayGain(metadata.native),
  };
};

// Reads a song's tags and saves its embedded cover to the art cache. Throws if the file can't be
// parsed.
export const readLyricsMetadata = async (filePath: string) => {
  musicMetadata ??= await importEsm<MusicMetadata>("music-metadata");
  const parsed = await musicMetadata.parseFile(filePath);
  const lyrics = lyricsOf(parsed) ?? "";
  const mp4 = tagFormat(filePath) === "mp4";
  if (mp4) await inspectMp4(filePath);
  return {
    isMp4: mp4,
    isMp3: parsed.format.container === "MPEG" && !!parsed.format.codec?.endsWith("Layer 3"),
    title: parsed.common.title?.trim() ?? "",
    artist:
      parsed.common.artist?.trim() ||
      parsed.common.artists?.filter(Boolean).join(", ").trim() ||
      "",
    album: parsed.common.album?.trim() ?? "",
    duration: parsed.format.duration,
    lyrics,
    hasLyrics: Boolean(lyrics) || id3Frames(parsed).some(({ id }) => id === "USLT" || id === "ULT"),
    ...readSyncedLyrics(parsed),
  };
};

export const readSongMetadata = async (filePath: string, mp4 = tagFormat(filePath) === "mp4") => {
  musicMetadata ??= await importEsm<MusicMetadata>("music-metadata");
  const parsed = await musicMetadata.parseFile(filePath);
  const picture =
    parsed.common.picture?.find((item) => item.type?.toLowerCase() === "cover (front)") ??
    parsed.common.picture?.[0];
  const artPath = picture ? saveArt(Buffer.from(picture.data), picture.format) : undefined;
  const metadata = extractMetadata(parsed, filePath, artPath);
  if (mp4) {
    const { streams } = await inspectMp4(filePath);
    metadata.hasVideo = streams.some((s) => s.handler === "vide");
    metadata.streamCodecs = streams.flatMap((s) => (s.codec ? [s.codec] : []));
  }
  return metadata;
};

export async function readEditableTags(filePath: string) {
  musicMetadata ??= await importEsm<MusicMetadata>("music-metadata");
  const { common, format } = await musicMetadata.parseFile(filePath, { skipCovers: true });
  if (tagFormat(filePath) === "mp4") await inspectMp4(filePath);
  else if (format.container !== "MPEG" || !format.codec?.endsWith("Layer 3")) return;
  const year = common.year || Number.parseInt(common.date?.slice(0, 4) ?? "", 10);
  return {
    artist:
      common.artists && common.artists.length > 1
        ? common.artists
            .map((artist) => artist.trim())
            .filter(Boolean)
            .join("/")
        : common.artist?.trim(),
    albumArtist: common.albumartist?.trim(),
    album: common.album?.trim(),
    genre: common.genre
      ?.map((genre) => genre.trim())
      .filter(Boolean)
      .join(", "),
    year: year ? String(year) : undefined,
  };
}

export async function readAudioAnalysisInfo(filePath: string) {
  musicMetadata ??= await importEsm<MusicMetadata>("music-metadata");
  const { format } = await musicMetadata.parseFile(filePath, { skipCovers: true });
  return { duration: format.duration, channels: format.numberOfChannels };
}
