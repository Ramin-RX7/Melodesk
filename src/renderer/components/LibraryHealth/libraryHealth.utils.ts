import type { DuplicateFile } from "../../../types/libraryHealth";
import type { FileItem } from "../../types";
import { getAlbumCounts } from "../GroupedView/groupedView.utils";

export const healthTagFields = ["title", "artist", "album"] as const;
export type HealthTag = (typeof healthTagFields)[number];
const normalize = (value?: string) =>
  value?.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();

export function readLibraryHealth(
  tracks: FileItem[],
  albumCovers: Record<string, string>,
  minimum: number,
) {
  const songs = tracks.filter(({ isDirectory, isMedia }) => isMedia && !isDirectory);
  const taggedArt = new Set(
    songs.flatMap(({ metadata }) => (metadata?.album && metadata.picture ? [metadata.album] : [])),
  );
  const missingAlbums = [...getAlbumCounts(songs)].filter(
    ([name, count]) =>
      count >= minimum &&
      !taggedArt.has(name) &&
      !(Object.prototype.hasOwnProperty.call(albumCovers, name) && albumCovers[name]),
  );
  const missingTags = songs.flatMap((track) => {
    const fields = healthTagFields.filter((field) => !track.metadata?.[field]?.trim());
    return fields.length ? [{ track, fields }] : [];
  });
  const likely = new Map<string, FileItem[]>();
  for (const track of songs) {
    const title = normalize(track.metadata?.title);
    const artist = normalize(track.metadata?.artist);
    const duration = track.metadata?.duration;
    if (!title || !artist || !duration || !Number.isFinite(duration) || duration < 0) continue;
    const key = JSON.stringify([title, artist, Math.round(duration)]);
    const group = likely.get(key);
    if (group) group.push(track);
    else likely.set(key, [track]);
  }
  return {
    missingArtwork: songs.filter(({ metadata }) => !metadata?.picture),
    missingAlbums,
    missingTags,
    likely: [...likely.values()].filter((group) => group.length > 1),
  };
}

export function verifiedGroups(matches: DuplicateFile[][], tracks: FileItem[]) {
  const byPath = new Map(tracks.map((track) => [track.path, track]));
  return matches.flatMap((group) => {
    const current = group.flatMap(({ path, mtime, size }) => {
      const track = byPath.get(path);
      return track?.isMedia &&
        track.mtime !== undefined &&
        Math.abs(track.mtime - mtime) < 0.001 &&
        (track.metadata?.fileSize ?? size) === size
        ? [track]
        : [];
    });
    return current.length > 1 ? [current] : [];
  });
}
