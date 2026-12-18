export type Page =
  | "home"
  | "library"
  | "library-health"
  | "artists"
  | "albums"
  | "genres"
  | "playlists"
  | "queue"
  | "details"
  | "settings";

export type NavTab = Exclude<Page, "queue" | "details" | "settings" | "library-health">;
