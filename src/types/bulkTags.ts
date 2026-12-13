export const BULK_TAG_FIELDS = ["artist", "albumArtist", "album", "genre", "year"] as const;
export type BulkTagField = (typeof BULK_TAG_FIELDS)[number];
export type BulkTagValues = Partial<Record<BulkTagField, string>>;
export type BulkTagEdits = Partial<
  Record<BulkTagField, { mode: "replace" | "fill"; value: string } | { mode: "clear" }>
>;
export type BulkTagTarget = { path: string; revision: string };
export type BulkTagTrack = { path: string } & (
  | { status: "ready"; revision: string; values: BulkTagValues }
  | { status: "unsupported" | "unavailable" | "read-failed" }
);
export type BulkTagResult = {
  path: string;
  status: "saved" | "unchanged" | "changed" | "unsupported-tag" | "write-failed";
};
