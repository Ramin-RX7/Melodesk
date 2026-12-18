import { beforeEach, expect, it } from "vitest";
import path from "node:path";
import type { FileItem, Playlist } from "../../../src/renderer/types";
import { dayMs, type SmartDefinition } from "../../../src/utils/smartPlaylistRules";
import { freshMain, seedUserData, waitFor } from "../../helpers/main";
import { makeTempDir } from "../../helpers/tempdir";

let electron: Awaited<ReturnType<typeof freshMain>>;
let root: string;
const track = (id: string, genre: string): FileItem => ({
  hash: id,
  path: path.join(root, `${id}.mp3`),
  name: `${id}.mp3`,
  isMedia: true,
  isDirectory: false,
  metadata: { title: id, genre: [genre] },
});
let first: FileItem;
let second: FileItem;
let third: FileItem;
const definition: SmartDefinition = {
  version: 1,
  group: {
    mode: "all",
    rules: [
      {
        mode: "any",
        rules: [
          { field: "genre", operator: "is", value: "jazz" },
          { field: "genre", operator: "is", value: "blues" },
        ],
      },
    ],
  },
  sort: [{ field: "title", descending: false }],
};

beforeEach(async () => {
  electron = await freshMain();
  root = makeTempDir();
  first = track("alpha", "Jazz");
  second = track("beta", "Blues");
  third = track("gamma", "Rock");
  await seedUserData({ "config.json": { libraryPaths: [root] } });
  const { setupPlaylistHandlers } = await import("../../../src/main/ipc/playlistHandlers");
  setupPlaylistHandlers();
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache([first, second, third]);
});

it("freezes rule edits and copies the full saved snapshot even after a track becomes unavailable", async () => {
  await seedUserData({ "config.json": { libraryPaths: [root], autoUpdateSmartPlaylists: false } });
  const smart = await electron.invoke<Playlist>("save-smart-playlist", "Mix", definition);
  expect(smart.songs).toEqual([first.path, second.path]);
  const edited: SmartDefinition = {
    ...definition,
    group: { mode: "all", rules: [{ field: "genre", operator: "is", value: "Rock" }] },
  };
  const pending = await electron.invoke<Playlist>("save-smart-playlist", "Mix", edited, smart.id);
  expect(pending.songs).toEqual(smart.songs);
  expect(pending.smart).toMatchObject({ status: "pending", lastUpdated: smart.smart?.lastUpdated });
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache([second, third]);
  const copy = await electron.invoke<Playlist>("copy-smart-playlist", smart.id, "Copy");
  expect(copy.smart).toBeUndefined();
  expect(copy.songs).toEqual(smart.songs);
  expect(await electron.invoke("update-playlist", smart.id, { songs: [] })).toBeNull();
  expect(await electron.invoke("add-songs-to-playlist", smart.id, [third.path])).toBeNull();
  expect(await electron.invoke("remove-playlist-duplicates", smart.id)).toBeNull();
  expect(await electron.invoke("remove-playlist-entries", smart.id, smart.songs, [0])).toBe(false);
  expect(await electron.invoke("refresh-smart-playlist", smart.id)).toMatchObject({
    songs: [third.path],
  });
  expect(await electron.invoke("preview-smart-playlist", { ...definition, group: 4 })).toBeNull();
});

it("updates from a regular playlist and keeps the previous snapshot when the source is deleted", async () => {
  const source = await electron.invoke<Playlist>("create-playlist", "Source");
  await electron.invoke("update-playlist", source.id, { songs: [first.path] });
  const matchSource: SmartDefinition = {
    ...definition,
    group: {
      mode: "all",
      rules: [...definition.group.rules, { field: "playlist", operator: "is", value: source.id }],
    },
  };
  const smart = await electron.invoke<Playlist>("save-smart-playlist", "Matches", matchSource);
  expect(smart.songs).toEqual([first.path]);
  await electron.invoke("update-playlist", source.id, { songs: [second.path] });
  await waitFor(
    async () =>
      (await electron.invoke<Playlist>("get-playlist", smart.id)).songs[0] === second.path,
  );
  await electron.invoke("delete-playlist", source.id);
  expect(await electron.invoke("refresh-smart-playlist", smart.id)).toBeNull();
  expect(await electron.invoke("get-playlist", smart.id)).toMatchObject({
    songs: [second.path],
    smart: { status: "missing-source" },
  });
});

it("pauses automatic refresh while a folder is offline and allows a manual refresh of the available library", async () => {
  const saved = await electron.invoke<Playlist>("save-smart-playlist", "Mix", definition);
  const win = electron.openWindow();
  await seedUserData({ "config.json": { libraryPaths: [root, path.join(root, "offline")] } });
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache([second]);
  const { smartPlaylistChanged } = await import("../../../src/main/services/smartPlaylistEvents");
  smartPlaylistChanged("library");
  await waitFor(() => win.webContents.sentOn("playlists-changed").length);
  expect(await electron.invoke("get-playlist", saved.id)).toMatchObject({
    songs: [first.path, second.path],
    smartOffline: true,
    smart: { lastUpdated: saved.smart?.lastUpdated },
  });
  expect(await electron.invoke("refresh-smart-playlist", saved.id)).toMatchObject({
    songs: [second.path],
  });
});

it("evaluates rolling play windows across months and preserves unknown legacy dates", async () => {
  const { recordPlay } = await import("../../../src/main/services/trackerService");
  const { recordLibraryDates, libraryDates } =
    await import("../../../src/main/services/library/libraryDates");
  const { evaluateSmartPlaylist, smartPlaylistContext } =
    await import("../../../src/main/services/smartPlaylists");
  recordLibraryDates([first, second], [first, second, third]);
  expect(libraryDates()).toMatchObject({ alpha: null, beta: null, gamma: expect.any(Number) });
  recordLibraryDates([first, second, third], [{ ...third, path: "/music/renamed.mp3" }]);
  expect(libraryDates().gamma).toEqual(expect.any(Number));
  const now = new Date(2026, 11, 1, 12).valueOf();
  recordPlay(first.hash!, now - 2 * dayMs);
  recordPlay(second.hash!, now - 4 * dayMs);
  const timed: SmartDefinition = {
    ...definition,
    limit: 1,
    group: {
      mode: "all",
      rules: [
        { field: "playsWithin", operator: "more", value: 0, days: 3 },
        { field: "added", operator: "missing" },
      ],
    },
  };
  const context = smartPlaylistContext([], true);
  expect(evaluateSmartPlaylist(timed, context, now)).toMatchObject({
    entries: [{ path: first.path }],
    total: 1,
    nextUpdate: now + dayMs,
  });
  expect(evaluateSmartPlaylist(timed, context, now + dayMs).entries).toEqual([]);
});

it("matches or excludes multiple values in one rule and supports saved technical rules", async () => {
  const { saveCache } = await import("../../../src/main/services/cacheService");
  first.metadata = { ...first.metadata, artist: "Alice", bitrate: 192000, year: 2025 };
  second.metadata = { ...second.metadata, artist: "Bob", bitrate: 320000, year: 2026 };
  third.metadata = { ...third.metadata, artist: "Charlie", bitrate: 192000, year: 2027 };
  saveCache([first, second, third]);
  const draft = (rule: SmartDefinition["group"]["rules"][number]): SmartDefinition => ({
    ...definition,
    group: { mode: "all", rules: [rule] },
  });
  const preview = (rule: SmartDefinition["group"]["rules"][number]) =>
    electron.invoke("preview-smart-playlist", draft(rule));
  expect(
    await preview({ field: "artist", operator: "oneOf", values: [" ALICE ", "Bob"] }),
  ).toMatchObject({ paths: [first.path, second.path] });
  expect(
    await preview({ field: "artist", operator: "noneOf", values: ["Alice", "Bob"] }),
  ).toMatchObject({ paths: [third.path] });
  expect(await preview({ field: "bitrate", operator: "more", value: 250 })).toMatchObject({
    paths: [second.path],
  });
  expect(await preview({ field: "artist", operator: "oneOf", values: [] })).toBeNull();
  expect(await preview({ field: "year", operator: "atLeast", value: 2026 })).toMatchObject({
    paths: [second.path, third.path],
  });
});
