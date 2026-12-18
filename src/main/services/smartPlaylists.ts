import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import type { FileItem, Playlist } from "../../renderer/types";
import {
  dayMs,
  isGroup,
  localDate,
  normalizeSmartText,
  smartFields,
  smartRules,
  type SmartChoices,
  type SmartDefinition,
  type SmartField,
  type SmartGroup,
  type SmartRule,
} from "../../utils/smartPlaylistRules";
import { hashPath } from "./hashUtil";
import { getCacheList } from "./cacheService";
import { getConfig } from "./configService";
import { getFavorites } from "./favoritesService";
import { getPlayCounts, getPlayTimestamps } from "./trackerService";
import { libraryDates } from "./library/libraryDates";
import { isSameOrInside, isSamePath } from "./library/libraryPaths";
import { splitArtists } from "./metadataService";

const trackId = (track: FileItem) => track.hash ?? hashPath(track.path);
const tags = {
  title: (track) => track.metadata?.title,
  artist: (track) => splitArtists(track.metadata?.artist ?? ""),
  albumArtist: (track) => splitArtists(track.metadata?.albumArtist ?? ""),
  album: (track) => track.metadata?.album,
  genre: (track) => track.metadata?.genre,
  year: (track) => track.metadata?.year,
  trackNumber: (track) => track.metadata?.trackNumber,
  bpm: (track) => track.metadata?.bpm,
  artwork: (track) => Boolean(track.metadata?.picture),
  lyrics: (track) => Boolean(track.metadata?.lyrics?.trim() || track.metadata?.hasSyncedLyrics),
  filename: (track) => track.name,
  format: (track) => path.extname(track.path).slice(1).toUpperCase(),
  duration: (track) => track.metadata?.duration,
  bitrate: (track) =>
    track.metadata?.bitrate === undefined ? undefined : track.metadata.bitrate / 1000,
  fileSize: (track) =>
    track.metadata?.fileSize === undefined ? undefined : track.metadata.fileSize / 1024 ** 2,
} satisfies Partial<
  Record<SmartField, (track: FileItem) => string | string[] | number | boolean | undefined>
>;

export function smartPlaylistContext(playlists: Playlist[], history = false) {
  const folders = getConfig().libraryPaths;
  const online = folders.filter((folder) => {
    try {
      return fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false;
    } catch {
      return false;
    }
  });
  return {
    tracks: getCacheList().filter(
      (track) =>
        track.isMedia &&
        !track.isDirectory &&
        online.some((folder) => isSameOrInside(track.path, folder)),
    ),
    folders,
    favorites: new Set(getFavorites()),
    counts: history ? getPlayCounts() : {},
    plays: history ? getPlayTimestamps() : new Map<string, number[]>(),
    dates: libraryDates(),
    playlists: new Map(
      playlists
        .filter(({ smart }) => !smart)
        .map(({ id, songs }) => [id, new Set(songs.map(hashPath))]),
    ),
  };
}
type Context = ReturnType<typeof smartPlaylistContext>;

export function getSmartChoices(playlists: Playlist[]): SmartChoices {
  const { tracks, folders } = smartPlaylistContext(playlists);
  const options = (values: string[]) => {
    const unique = new Map<string, string>();
    for (const raw of values) {
      const value = raw.trim();
      const key = normalizeSmartText(value);
      if (key && !unique.has(key)) unique.set(key, value);
    }
    return [...unique.values()]
      .sort((a, b) => a.localeCompare(b))
      .map((value) => ({ value, label: value }));
  };
  return {
    artist: options(tracks.flatMap(tags.artist)),
    albumArtist: options(tracks.flatMap(tags.albumArtist)),
    album: options(tracks.flatMap((track) => tags.album(track) ?? [])),
    genre: options(tracks.flatMap((track) => tags.genre(track) ?? [])),
    format: options(tracks.map(tags.format)),
    folder: folders.map((value) => ({ value, label: value })),
    playlist: playlists
      .filter(({ smart }) => !smart)
      .map(({ id, name }) => ({ value: id, label: name })),
  };
}

function firstAfter(values: number[], time: number) {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (values[middle] <= time) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function evaluateSmartPlaylist(
  definition: SmartDefinition,
  context: Context,
  now = Date.now(),
) {
  const rules = smartRules(definition.group);
  const missingSources = [
    ...new Set(
      rules.flatMap((rule) =>
        rule.field === "playlist" && !context.playlists.has(String(rule.value))
          ? [String(rule.value)]
          : [],
      ),
    ),
  ];
  if (missingSources.length) return { entries: [], total: 0, missingSources, nextUpdate: Infinity };
  let nextUpdate = Infinity;
  const matches = [];
  for (const track of context.tracks) {
    const id = trackId(track);
    const plays = context.plays.get(id) ?? [];
    const playbackEnd = firstAfter(plays, now);
    const dateFor = (field: SmartField) =>
      field === "added"
        ? (context.dates[id] ?? undefined)
        : field === "firstPlayed"
          ? playbackEnd
            ? plays[0]
            : undefined
          : plays[playbackEnd - 1];
    const valueFor = (field: SmartField) => {
      switch (field) {
        case "added":
        case "firstPlayed":
        case "lastPlayed":
          return dateFor(field);
        case "favorite":
          return context.favorites.has(id);
        case "playCount":
          return context.counts[id] ?? 0;
        case "folder":
          return context.folders.filter((folder) => isSameOrInside(track.path, folder));
        default:
          return tags[field as keyof typeof tags]?.(track);
      }
    };
    const compareRule = ({ field, operator, value, values: wanted, upper, days }: SmartRule) => {
      if (field === "playlist") {
        const present = context.playlists.get(String(value))!.has(hashPath(track.path));
        return operator === "is" ? present : !present;
      }
      const kind = smartFields[field][1];
      let actual = valueFor(field);
      if (kind === "window") {
        const cutoff = firstAfter(plays, now - days! * dayMs);
        if (cutoff < playbackEnd) nextUpdate = Math.min(nextUpdate, plays[cutoff] + days! * dayMs);
        actual = playbackEnd - cutoff;
      }
      if (operator === "yes" || operator === "no") return actual === (operator === "yes");
      const values = (Array.isArray(actual) ? actual : [actual]).filter((item) =>
        typeof item === "string"
          ? Boolean(item.trim())
          : typeof item === "number" && Number.isFinite(item),
      );
      if (operator === "missing") return !values.length;
      if (!values.length) return false;
      if (kind === "date") {
        const date = Number(actual);
        if (operator === "within") {
          const end = date + Number(value) * dayMs;
          if (end > now) nextUpdate = Math.min(nextUpdate, end);
          return date <= now && end > now;
        }
        const start = localDate(String(value))!;
        if (operator === "before") return date < +start;
        const end = new Date(start);
        end.setDate(end.getDate() + 1);
        return operator === "after" ? date >= +end : date >= +start && date < +end;
      }
      if (typeof actual === "number") {
        if (operator === "less") return actual < Number(value);
        if (operator === "more") return actual > Number(value);
        if (operator === "atLeast") return actual >= Number(value);
        if (operator === "between") return actual >= Number(value) && actual <= upper!;
        return operator === "is" ? actual === value : actual !== value;
      }
      if (operator === "oneOf" || operator === "noneOf") {
        const found = wanted!.some((choice) =>
          values.some((entry) =>
            field === "folder"
              ? isSamePath(String(entry), choice)
              : normalizeSmartText(String(entry)) === normalizeSmartText(choice),
          ),
        );
        return operator === "oneOf" ? found : !found;
      }
      const needle = normalizeSmartText(String(value));
      const equal = values.some((entry) =>
        field === "folder"
          ? isSamePath(String(entry), String(value))
          : normalizeSmartText(String(entry)) === needle,
      );
      if (operator === "is" || operator === "isNot") return operator === "is" ? equal : !equal;
      const found = values.some((entry) => {
        const text = normalizeSmartText(String(entry));
        return operator === "starts" || operator === "notStarts"
          ? text.startsWith(needle)
          : text.includes(needle);
      });
      return operator === "excludes" || operator === "notStarts" ? !found : found;
    };
    // Visit every leaf so the next refresh is scheduled even for a currently unmatched track.
    const evaluateGroup = (group: SmartGroup): boolean => {
      const results = group.rules.map((rule) =>
        isGroup(rule) ? evaluateGroup(rule) : compareRule(rule),
      );
      if (group.mode === "all") return results.every(Boolean);
      return group.mode === "any" ? results.some(Boolean) : !results.some(Boolean);
    };
    if (!evaluateGroup(definition.group)) continue;
    const sort = definition.sort.map(({ field }) => {
      if (field === "shuffled") return createHash("sha256").update(id).digest("hex");
      if (field === "title") return track.metadata?.title?.trim() || track.name;
      if (field === "artist") return track.metadata?.artist?.trim() || undefined;
      if (field === "album") return track.metadata?.album?.trim() || undefined;
      return valueFor(field);
    });
    matches.push({ id, path: track.path, sort, trackNumber: track.metadata?.trackNumber });
  }
  matches.sort((a, b) => {
    for (const [index, order] of definition.sort.entries()) {
      const left = a.sort[index];
      const right = b.sort[index];
      if (left === undefined || right === undefined) {
        if (left !== right) return left === undefined ? 1 : -1;
        continue;
      }
      const comparison =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), undefined, {
              sensitivity: "base",
              numeric: true,
            });
      if (comparison) return order.descending ? -comparison : comparison;
      if (order.field === "album" && a.trackNumber !== b.trackNumber)
        return (a.trackNumber ?? Infinity) - (b.trackNumber ?? Infinity);
    }
    return a.id.localeCompare(b.id);
  });
  return {
    entries: matches
      .slice(0, definition.limit ?? matches.length)
      .map(({ id, path }) => ({ id, path })),
    total: matches.length,
    missingSources,
    nextUpdate,
  };
}
