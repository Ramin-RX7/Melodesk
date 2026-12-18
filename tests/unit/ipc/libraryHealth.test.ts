import fs from "node:fs/promises";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import type {
  DuplicateProgress,
  DuplicateScanResult,
  UnavailablePlaylist,
} from "../../../src/types/libraryHealth";
import type { FileItem, Playlist } from "../../../src/renderer/types";
import type { PlaylistUndo } from "../../../src/types/undo";
import { freshMain, useLibrary, type TestLibrary } from "../../helpers/main";

let electron: Awaited<ReturnType<typeof freshMain>>;
let library: TestLibrary;

const indexed = (file: string): FileItem => ({
  path: file,
  name: path.basename(file),
  isMedia: true,
  isDirectory: false,
});

beforeEach(async () => {
  electron = await freshMain();
  library = await useLibrary();
  const { setupPlaylistHandlers } = await import("../../../src/main/ipc/playlistHandlers");
  const { registerLibraryHealthHandlers } =
    await import("../../../src/main/ipc/libraryHealthHandlers");
  setupPlaylistHandlers();
  registerLibraryHealthHandlers();
});

it("verifies identical untagged files, skips outside files, and cancels an active check", async () => {
  const original = library.file("Library A/Singles/untagged track.mp3");
  const copy = library.file("Library A/copied.mp3");
  const different = library.file("Library A/different.mp3");
  const outside = path.join(library.root, "outside.mp3");
  const bytes = await fs.readFile(original);
  await fs.copyFile(original, copy);
  await fs.copyFile(original, outside);
  bytes[bytes.length - 1] ^= 1;
  await fs.writeFile(different, bytes);
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache([original, copy, different, outside].map(indexed));
  const win = electron.openWindow();
  const result = await electron.invoke<DuplicateScanResult>("scan-duplicate-files");
  expect(result).toMatchObject({
    status: "done",
    skipped: 1,
    groups: [[{ path: original }, { path: copy }]],
  });
  expect(win.webContents.sentOn<DuplicateProgress>("duplicate-scan-progress").at(-1)?.phase).toBe(
    "verifying",
  );

  const scan = electron.invoke("scan-duplicate-files");
  await electron.invoke("cancel-duplicate-scan");
  await expect(scan).resolves.toEqual({ status: "cancelled" });
});

it("omits a file that changes after hashing", async () => {
  const original = library.file("Library A/Singles/untagged track.mp3");
  const copy = library.file("Library A/copied.mp3");
  await fs.copyFile(original, copy);
  const bytes = await fs.readFile(original);
  bytes[bytes.length - 1] ^= 1;
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache([original, copy].map(indexed));
  const win = electron.openWindow();
  win.webContents.on("__sent", (channel: string, value: DuplicateProgress) => {
    if (
      channel === "duplicate-scan-progress" &&
      value.phase === "verifying" &&
      value.processed === 0
    )
      writeFileSync(copy, bytes);
  });
  expect(await electron.invoke("scan-duplicate-files")).toEqual({
    status: "done",
    skipped: 1,
    groups: [],
  });
});

it("checks playlist revisions and availability and undoes removal at the original positions", async () => {
  const existing = library.file("Library A/Singles/untagged track.mp3");
  const missing = library.file("Library A/missing.mp3");
  const offline = library.file("Library B/Night Drive.mp3");
  const returned = library.file("Library A/returned.mp3");
  await fs.rename(library.b, path.join(library.root, "offline"));
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache([indexed(existing)]);
  const win = electron.openWindow();
  await electron.invoke("take-pending-notifications");
  const playlist = await electron.invoke<Playlist>("create-playlist", "Review");
  const songs = [missing, existing, missing, offline, returned];
  await electron.invoke("update-playlist", playlist.id, { songs });
  const [review] = await electron.invoke<UnavailablePlaylist[]>("get-unavailable-playlist-entries");
  expect(review.entries).toEqual([
    { path: missing, index: 0, offline: false },
    { path: missing, index: 2, offline: false },
    { path: offline, index: 3, offline: true },
    { path: returned, index: 4, offline: false },
  ]);
  await fs.copyFile(existing, returned);
  const remove = (indices: number[], expected = songs) =>
    electron.invoke("remove-unavailable-playlist-entries", playlist.id, expected, indices);
  expect(await remove([0], songs.slice(1))).toBe("changed");
  expect(await remove([3])).toBe("changed");
  expect(await remove([4])).toBe("changed");
  expect(await remove([1])).toBe("changed");
  expect(await remove([0, 2])).toBe("removed");
  expect(await electron.invoke("get-playlist", playlist.id)).toMatchObject({
    songs: [existing, offline, returned],
  });
  const undo = win.webContents
    .sentOn<{ playlistUndo?: PlaylistUndo }>("notification")
    .at(-1)?.playlistUndo;
  expect(undo).toBeDefined();
  expect(await electron.invoke("undo-playlist-removal", playlist.id, undo!.token)).toBe("restored");
  expect(await electron.invoke("get-playlist", playlist.id)).toMatchObject({ songs });
});
