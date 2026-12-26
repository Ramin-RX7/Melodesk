import { FileItem } from "../../types";
import { artistsOf, UNKNOWN_ARTIST } from "../../../utils/metadata";
import { ArtistDetailOptions, GroupSortBy, GroupType } from "./types";

const songTitle = (song: FileItem) => song.metadata?.title || song.name;
const albumTitle = (song: FileItem) => {
  const album = song.metadata?.album;
  return album?.trim() ? album : undefined;
};
const compareText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "base" });
const compareTitle = (a: FileItem, b: FileItem) => compareText(songTitle(a), songTitle(b));
const compareTracks = (a: FileItem, b: FileItem) =>
  compareTitle(a, b) || a.path.localeCompare(b.path);
const positiveNumber = (value: number | undefined) =>
  value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;

export const matchesSong = (track: FileItem, query: string) =>
  !query ||
  [
    songTitle(track),
    track.metadata?.hasVideo ? track.name : undefined,
    track.metadata?.artists?.join(" ") || track.metadata?.artist,
    track.metadata?.albumArtist,
    track.metadata?.album,
  ].some((value) => value?.toLowerCase().includes(query));

export function getAlbumCounts(allTracks: FileItem[]) {
  const counts = new Map<string, number>();
  for (const track of allTracks) {
    const album = albumTitle(track);
    if (album) counts.set(album, (counts.get(album) ?? 0) + 1);
  }
  return counts;
}

export type ArtistAlbumSection = {
  album: string | null;
  year?: number;
  songs: FileItem[];
};
type ArtistAlbum = ArtistAlbumSection & { album: string };

export function getArtistDiscography(
  allTracks: FileItem[],
  artist: string,
  minSongsForAlbum: number,
) {
  const counts = getAlbumCounts(allTracks);
  const songs: FileItem[] = [];
  const videos: FileItem[] = [];
  for (const track of allTracks) {
    if (artistsOf(track).includes(artist)) (track.metadata?.hasVideo ? videos : songs).push(track);
  }
  const albums = new Map<string, ArtistAlbum>();
  const otherSongs: FileItem[] = [];

  for (const track of songs) {
    const album = albumTitle(track);
    if (!album || (counts.get(album) ?? 0) < minSongsForAlbum) {
      otherSongs.push(track);
      continue;
    }

    const section: ArtistAlbum = albums.get(album) ?? { album, songs: [] };
    const year = positiveNumber(track.metadata?.year);
    if (year !== undefined && (section.year === undefined || year < section.year)) {
      section.year = year;
    }
    section.songs.push(track);
    albums.set(album, section);
  }
  return { songs, videos, albums: [...albums.values()], otherSongs };
}

function compareOptional<T>(
  a: T | undefined,
  b: T | undefined,
  compare: (a: T, b: T) => number,
  descending = false,
) {
  if (a === undefined || b === undefined) return Number(a === undefined) - Number(b === undefined);
  return compare(a, b) * (descending ? -1 : 1);
}

const compareNumber = (a: number, b: number) => a - b;
const compareTrackNumber = (a: FileItem, b: FileItem) =>
  compareOptional(
    positiveNumber(a.metadata?.trackNumber),
    positiveNumber(b.metadata?.trackNumber),
    compareNumber,
  );

export function getArtistDisplay(
  discography: ReturnType<typeof getArtistDiscography>,
  search: string,
  options: ArtistDetailOptions,
) {
  const query = search.toLowerCase();
  const filter = (songs: FileItem[]) => songs.filter((song) => matchesSong(song, query));

  if (options.view !== "albums") {
    const songs = filter(options.view === "videos" ? discography.videos : discography.songs).sort(
      (a, b) => {
        switch (options.songSort) {
          case "album":
            return (
              compareOptional(albumTitle(a), albumTitle(b), compareText, options.songsDescending) ||
              compareTrackNumber(a, b) ||
              compareTracks(a, b)
            );
          case "year":
            return (
              compareOptional(
                positiveNumber(a.metadata?.year),
                positiveNumber(b.metadata?.year),
                compareNumber,
                options.songsDescending,
              ) || compareTracks(a, b)
            );
          default:
            return (
              compareOptional(
                a.metadata?.title?.trim() || undefined,
                b.metadata?.title?.trim() || undefined,
                compareText,
                options.songsDescending,
              ) || compareTracks(a, b)
            );
        }
      },
    );
    return { songs, sections: undefined };
  }

  const sections: ArtistAlbumSection[] = discography.albums
    .map((section) => ({
      ...section,
      songs: filter(section.songs).sort((a, b) => compareTrackNumber(a, b) || compareTracks(a, b)),
    }))
    .filter((section) => section.songs.length)
    .sort((a, b) => {
      const byTitle = compareText(a.album, b.album) || a.album.localeCompare(b.album);
      return options.albumSort === "alphabet"
        ? byTitle
        : compareOptional(a.year, b.year, compareNumber, options.albumSort === "newest") || byTitle;
    });
  const other = filter(discography.otherSongs).sort(compareTracks);
  if (other.length) sections.push({ album: null, songs: other });
  return { songs: sections.flatMap((section) => section.songs), sections };
}

export function getFilteredSongs(
  allTracks: FileItem[],
  selectedGroup: string,
  type: GroupType,
  searchQuery: string,
  sortDescending: boolean,
) {
  const query = searchQuery.toLowerCase();
  const filteredSongs = allTracks.filter((track) => {
    const meta = track.metadata;
    // Songs without tags still belong to the "Unknown Artist" group.
    if (!meta && type !== "artist") return false;

    const isMatch =
      type === "artist"
        ? artistsOf(track).includes(selectedGroup)
        : type === "album"
          ? meta!.album === selectedGroup
          : type === "genre"
            ? meta!.genre?.some((g) => g.toLowerCase() === selectedGroup.toLowerCase())
            : false;

    if (!isMatch) return false;

    return matchesSong(track, query);
  });

  filteredSongs.sort((a, b) => {
    if (type === "album") {
      const trackA = a.metadata?.trackNumber ?? Number.MAX_SAFE_INTEGER;
      const trackB = b.metadata?.trackNumber ?? Number.MAX_SAFE_INTEGER;

      const res = trackA - trackB;

      return sortDescending ? -res : res;
    }

    const titleA = a.metadata?.title || a.name;
    const titleB = b.metadata?.title || b.name;

    const res = titleA.localeCompare(titleB, undefined, {
      sensitivity: "base",
    });

    return sortDescending ? -res : res;
  });

  return filteredSongs;
}

export function getGroupEntries(
  allTracks: FileItem[],
  type: GroupType,
  searchQuery: string,
  sortBy: GroupSortBy,
  sortDescending: boolean,
  normalizeGenre: (genre: string) => string,
  /** Albums with fewer songs are left out (config.minSongsForAlbum). */
  minSongsForAlbum?: number,
) {
  const groups = type === "album" ? getAlbumCounts(allTracks) : new Map<string, number>();
  const count = (name: string) => groups.set(name, (groups.get(name) ?? 0) + 1);

  if (type === "artist") {
    allTracks.forEach((track) => artistsOf(track).forEach(count));
  } else if (type === "genre") {
    allTracks.forEach((track) =>
      track.metadata?.genre?.forEach((genre) => count(normalizeGenre(genre.trim()))),
    );
  }

  let entries = [...groups];

  if (type === "album" && minSongsForAlbum !== undefined) {
    entries = entries.filter(([, count]) => count >= minSongsForAlbum);
  }

  if (searchQuery) {
    const query = searchQuery.toLowerCase();

    entries = entries.filter(([name]) => name.toLowerCase().includes(query));
  }

  entries.sort((a, b) => {
    const byName = () => a[0].localeCompare(b[0], undefined, { sensitivity: "base" });
    const res = sortBy === "count" ? a[1] - b[1] || byName() : byName();

    return sortDescending ? -res : res;
  });

  // "Unknown Artist" isn't a real artist: always list it last.
  if (type === "artist") {
    const unknown = entries.findIndex(([name]) => name === UNKNOWN_ARTIST);
    if (unknown >= 0) entries.push(...entries.splice(unknown, 1));
  }

  return entries;
}
