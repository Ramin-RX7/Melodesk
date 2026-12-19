import type { FileItem, Playlist, PlayRecord } from "../renderer/types";
import { BUILT_IN_PLAYLIST_NAMES } from "../types/playlist";

export const FAVORITES_ID = "__favorites__";
export const BUILT_IN_HISTORY_LIMIT = 100;
const recentId = "__recently_played__";
const mostPlayedId = "__most_played__";
const descriptions = {
  [recentId]: "Your most recently played songs • updates automatically",
  [mostPlayedId]: "The songs you play the most • updates automatically",
  [FAVORITES_ID]: "Songs you’ve added to Favorites",
};

export function builtInPlaylistCatalog(
  tracksById: ReadonlyMap<string, FileItem>,
  recentPlays: PlayRecord[],
  playCounts: Record<string, number>,
  favoriteIds: readonly string[] | undefined,
): Playlist[] {
  const recent = new Set<string>();
  for (const { hash } of recentPlays) {
    const track = tracksById.get(hash);
    if (track) recent.add(track.path);
    if (recent.size === BUILT_IN_HISTORY_LIMIT) break;
  }
  const mostPlayed = Object.entries(playCounts)
    .filter(([id]) => tracksById.has(id))
    .sort((a, b) => b[1] - a[1])
    .slice(0, BUILT_IN_HISTORY_LIMIT)
    .map(([id]) => tracksById.get(id)!.path);
  const favorites = (favoriteIds ?? []).flatMap((id) => {
    const track = tracksById.get(id);
    return track ? [track.path] : [];
  });
  const songs = { [recentId]: [...recent], [mostPlayedId]: mostPlayed, [FAVORITES_ID]: favorites };
  const now = new Date().toISOString();
  return ([recentId, mostPlayedId, FAVORITES_ID] as const).map((id) => ({
    id,
    name: BUILT_IN_PLAYLIST_NAMES[id],
    description: descriptions[id],
    songs: songs[id],
    isFixed: true,
    createdAt: now,
    updatedAt: now,
  }));
}
