export const UNDO_DURATION_MS = 10_000;

export type PlaylistUndo = { playlistId: string; token: string; expiresAt: number };
export type PlaylistUndoResult = "restored" | "stale" | "write-failed";
