import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, expect, it } from "vitest";
import type { BulkTagResult, BulkTagTrack } from "../../../src/types/bulkTags";
import { freshMain, useLibrary, type TestLibrary } from "../../helpers/main";

let electron: Awaited<ReturnType<typeof freshMain>>;
let library: TestLibrary;

beforeEach(async () => {
  electron = await freshMain();
  library = await useLibrary();
  const { updateLibrary } = await import("../../../src/main/services/library/libraryUpdater");
  await updateLibrary();
  const { registerMetadataHandlers } = await import("../../../src/main/ipc/metadataHandlers");
  registerMetadataHandlers();
});

it("updates each selected MP3 once, keeps other frames, and refreshes the cache after a partial batch", async () => {
  const first = library.file("Library A/Album One/01 First Light.mp3");
  const second = library.file("Library B/Night Drive.mp3");
  const wav = library.file("Library A/Singles/field recording.wav");
  const outside = path.join(library.root, "outside.mp3");
  await fs.copyFile(first, outside);
  const outsideBefore = await fs.readFile(outside);
  const { readLyricsMetadata, readSongMetadata } =
    await import("../../../src/main/services/metadataService");
  const { fileRevision } = await import("../../../src/main/services/tagWrites");
  const { replaceMp3SyncedLyrics } = await import("../../../src/main/services/mp3Lyrics");
  const lines = [{ atMs: 100, text: "First line" }];
  const synced = await replaceMp3SyncedLyrics(
    first,
    fileRevision(await fs.lstat(first, { bigint: true })),
    lines,
    "First line",
  );
  expect(synced.status).toBe("saved");
  const before = await readSongMetadata(first);
  const preview = await electron.invoke<BulkTagTrack[]>("get-bulk-tag-tracks", [
    first,
    first,
    second,
    wav,
    outside,
    "../outside.mp3",
  ]);
  expect(preview.map(({ status }) => status)).toEqual([
    "ready",
    "ready",
    "unsupported",
    "unavailable",
  ]);
  const targets = preview.filter((file) => file.status === "ready");
  const timestamp = new Date(Date.now() - 3_600_000);
  await fs.utimes(second, timestamp, timestamp);

  const win = electron.openWindow();
  const edits = {
    album: { mode: "replace", value: "New Album" },
    albumArtist: { mode: "fill", value: "Various Artists" },
    artist: { mode: "fill", value: "Keep the original artist" },
    genre: { mode: "clear" },
  };
  const result = await electron.invoke<BulkTagResult[]>(
    "save-bulk-tags",
    [targets[0], targets[0], targets[1], { path: outside, revision: targets[0].revision }],
    edits,
  );
  expect(result).toEqual([
    { path: first, status: "saved" },
    { path: second, status: "changed" },
    { path: outside, status: "changed" },
  ]);
  expect(await fs.readFile(outside)).toEqual(outsideBefore);
  expect(await readSongMetadata(first)).toMatchObject({
    album: "New Album",
    albumArtist: "Various Artists",
    artist: before.artist,
    title: before.title,
    trackNumber: before.trackNumber,
    year: before.year,
    picture: before.picture,
  });
  expect((await readSongMetadata(first)).genre).toBeUndefined();
  expect(await readLyricsMetadata(first)).toMatchObject({
    lyrics: "First line",
    syncedLyrics: lines,
  });
  const { waitFor } = await import("../../helpers/main");
  await waitFor(() => win.webContents.sentOn("library-updated").length);
  expect(win.webContents.sentOn("library-updated")).toHaveLength(1);
  const { getCache } = await import("../../../src/main/services/cacheService");
  const { hashPath } = await import("../../../src/main/services/hashUtil");
  expect(getCache()[hashPath(first)].metadata?.albumArtist).toBe("Various Artists");
});

it("clears legacy ID3v1 values without removing the audio or unrelated tags", async () => {
  const file = library.file("Library A/Singles/untagged track.mp3");
  const tag = Buffer.alloc(128);
  tag.write("TAGLegacy Title");
  tag.write("Legacy Artist", 33);
  tag.write("Legacy Album", 63);
  tag.write("1985", 93);
  tag[127] = 17;
  const audio = await fs.readFile(file);
  await fs.appendFile(file, tag);
  const targets = await electron.invoke<BulkTagTrack[]>("get-bulk-tag-tracks", [file]);
  expect(targets[0]).toMatchObject({ status: "ready", values: { year: "1985", genre: "Rock" } });
  const win = electron.openWindow();
  expect(
    await electron.invoke("save-bulk-tags", targets, {
      year: { mode: "clear" },
      genre: { mode: "clear" },
      artist: { mode: "clear" },
    }),
  ).toEqual([{ path: file, status: "saved" }]);
  const { readSongMetadata } = await import("../../../src/main/services/metadataService");
  const metadata = await readSongMetadata(file);
  expect(metadata).toMatchObject({ title: "Legacy Title", album: "Legacy Album" });
  expect(metadata.artist).toBeUndefined();
  expect(metadata.genre).toBeUndefined();
  expect(metadata.year).toBeUndefined();
  expect((await fs.readFile(file)).subarray(0, -128)).toEqual(audio);
  const { waitFor } = await import("../../helpers/main");
  await waitFor(() => win.webContents.sentOn("library-updated").length);
});
