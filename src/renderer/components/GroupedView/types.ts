export type GroupType = "artist" | "album" | "genre";

export type GroupSortBy = "alphabet" | "count";

export type ArtistDetailOptions = {
  view: "songs" | "albums" | "videos";
  songSort: "title" | "album" | "year";
  songsDescending: boolean;
  albumSort: "newest" | "oldest" | "alphabet";
};

export const DEFAULT_ARTIST_DETAIL: ArtistDetailOptions = {
  view: "songs",
  songSort: "title",
  songsDescending: false,
  albumSort: "newest",
};

export interface SelectedGroup {
  type: GroupType;
  name: string;
}
