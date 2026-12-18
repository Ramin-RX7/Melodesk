export type LibraryHealthCategory = "artwork" | "tags" | "duplicates" | "playlists";

export type DuplicateFile = { path: string; mtime: number; size: number };
export type DuplicateProgress = {
  phase: "checking" | "hashing" | "verifying";
  processed: number;
  total: number;
};
export type DuplicateScanResult =
  | { status: "done"; groups: DuplicateFile[][]; skipped: number }
  | { status: "cancelled" | "busy" | "failed" };

export type UnavailablePlaylist = {
  id: string;
  name: string;
  songs: string[];
  entries: { path: string; index: number; offline: boolean }[];
};
export type UnavailableRemovalResult = "removed" | "changed" | "failed";
