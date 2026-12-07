import fs from "node:fs/promises";
import path from "node:path";
import NodeID3 from "node-id3";
import { beforeEach, expect, it, vi } from "vitest";
import type { CoverArtImage, CoverArtResult, CoverArtTargets } from "../../../src/renderer/types";
import { silentMp3, solidPng } from "../../fixtures/generate.mjs";
import { freshMain, profilePath, useLibrary } from "../../helpers/main";

const updateLibrary = vi.fn(async (_files: string[]) => {});
const audio = silentMp3(1);
const originalPicture = solidPng([1, 2, 3]);
const replacement = solidPng([8, 9, 10]);
let electron: Awaited<ReturnType<typeof freshMain>>;
let first: string;
let second: string;
let outside: string;
let original: Buffer;

beforeEach(async () => {
  electron = await freshMain();
  updateLibrary.mockClear();
  vi.doMock("../../../src/main/services/library/libraryUpdater", () => ({ updateLibrary }));
  const lib = await useLibrary();
  first = lib.file("Library A/Album One/01 First Light.mp3");
  second = lib.file("Library A/Album One/02 Second Wind.mp3");
  outside = lib.file("carried.png");
  original = Buffer.concat([
    NodeID3.create({
      title: "Test",
      album: "Album One",
      artist: "Alpha",
      unsynchronisedLyrics: { language: "und", text: "Keep these lyrics" },
      image: {
        mime: "image/png",
        type: { id: 4 },
        description: "Back cover",
        imageBuffer: originalPicture,
      },
    }),
    audio,
  ]);
  await Promise.all([
    fs.writeFile(first, original),
    fs.writeFile(second, original),
    fs.writeFile(outside, replacement),
  ]);
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache(
    [first, second].map((file, i) => ({
      path: file,
      name: path.basename(file),
      isDirectory: false,
      isMedia: true,
      metadata: { album: "Album One", artist: i ? "Beta" : "Alpha" },
    })),
  );
  (await import("../../../src/main/ipc/artistHandlers")).setupArtistHandlers();
  (await import("../../../src/main/ipc/coverArtHandlers")).registerCoverArtHandlers();
});

it("updates only the checked song and persists a separate album display cover", async () => {
  const win = electron.openWindow();
  const scope = { type: "album", name: "Album One" };
  const { tracks, mixedArtists } = await electron.invoke<CoverArtTargets>(
    "get-cover-art-targets",
    scope,
  );
  expect(mixedArtists).toBe(true);
  const songTargets = await electron.invoke<CoverArtTargets>("get-cover-art-targets", {
    type: "song",
    path: second,
  });
  expect(songTargets.tracks.map(({ track }) => track.path)).toEqual([second, first]);
  electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [outside] });
  const { token } = await electron.invoke<CoverArtImage>("pick-cover-art-image");
  const selected = [
    { path: second, revision: tracks.find(({ track }) => track.path === second)?.revision },
  ];
  const result = await electron.invoke<CoverArtResult>("save-cover-art", scope, token, selected);

  expect(result).toMatchObject({
    albumCover: "saved",
    results: [{ path: second, status: "saved" }],
  });
  expect(await fs.readFile(first)).toEqual(original);
  expect((await fs.readFile(second)).subarray(-audio.length)).toEqual(audio);
  const { parseFile } = await import("music-metadata");
  const parsed = await parseFile(second);
  expect(parsed.common.lyrics?.[0].text).toBe("Keep these lyrics");
  expect(parsed.common.picture?.map(({ type }) => type)).toEqual(["Cover (back)", "Cover (front)"]);
  const [saved] = result.results;
  if (saved.status !== "saved") throw new Error(saved.status);
  const picture = saved.track.metadata!.picture!;
  expect(await fs.readFile(picture)).toEqual(replacement);
  expect(await electron.invoke("get-album-covers")).toEqual({ "Album One": picture });
  expect(JSON.parse(await fs.readFile(await profilePath("album_covers.json"), "utf8"))).toEqual({
    "Album One": picture,
  });
  expect(updateLibrary).toHaveBeenCalledExactlyOnceWith([second]);
  expect(win.webContents.sentOn("artwork-changed")).toHaveLength(1);
  expect(await electron.invoke("reset-album-cover", "Album One")).toBe(true);
  expect(await electron.invoke("get-album-covers")).toEqual({});
  expect(await fs.readFile(picture)).toEqual(replacement);
});

it("reports stale and out-of-scope tracks without stopping valid writes", async () => {
  electron.openWindow();
  const scope = { type: "song", path: first };
  const { tracks } = await electron.invoke<CoverArtTargets>("get-cover-art-targets", scope);
  await fs.writeFile(first, Buffer.concat([original, Buffer.from("changed")]));
  const changed = await fs.readFile(first);
  electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [outside] });
  const { token } = await electron.invoke<CoverArtImage>("pick-cover-art-image");
  const result = await electron.invoke<CoverArtResult>("save-cover-art", scope, token, [
    { path: first, revision: tracks[0].revision },
    { path: outside, revision: tracks[0].revision },
    { path: second, revision: tracks[1].revision },
  ]);
  expect(result.results.map(({ status }) => status)).toEqual(["changed", "changed", "saved"]);
  expect(await fs.readFile(first)).toEqual(changed);
  expect(await fs.readFile(outside)).toEqual(replacement);
  expect(await electron.invoke("get-album-covers")).toEqual({});
  expect(updateLibrary).toHaveBeenCalledExactlyOnceWith([second]);
});

it("previews, saves and resets a cached artist picture while retaining the bio", async () => {
  const win = electron.openWindow();
  await electron.invoke("update-artist-info", "Alpha", { bio: "Keep this" });
  electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [outside] });
  const picked = await electron.invoke<string>("select-artist-image");
  expect(await electron.invoke("set-artist-picture", "Alpha", outside)).toBeNull();
  expect(await electron.invoke("set-artist-picture", "Alpha", picked)).toEqual({
    name: "Alpha",
    bio: "Keep this",
    picture: picked,
  });
  expect(await electron.invoke("get-artist-pictures")).toEqual({ Alpha: picked });
  expect(await electron.invoke("set-artist-picture", "Alpha", null)).toEqual({
    name: "Alpha",
    bio: "Keep this",
  });
  expect(await electron.invoke("get-artist-pictures")).toEqual({});
  expect(win.webContents.sentOn("artwork-changed")).toHaveLength(2);
});
