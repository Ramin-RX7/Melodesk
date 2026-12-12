import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ContextMenuAction, FileItem, Playlist } from "../../../src/renderer/types";
import type { PlaylistUndo } from "../../../src/types/undo";
import { FakeBrowserWindow } from "../../helpers/electron";
import { freshMain, profilePath, seedUserData, useLibrary, waitFor } from "../../helpers/main";

let electron: Awaited<ReturnType<typeof freshMain>>;
let win: FakeBrowserWindow;

beforeEach(async () => {
  electron = await freshMain();
  win = electron.openWindow();
  const { setupPlaylistHandlers } = await import("../../../src/main/ipc/playlistHandlers");
  setupPlaylistHandlers();
  await electron.invoke("take-pending-notifications");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const toasts = () =>
  win.webContents.sentOn<{ level: string; message: string; playlistUndo?: PlaylistUndo }>(
    "notification",
  );
const undoRemoval = (request = toasts().at(-1)?.playlistUndo) => {
  expect(request).toBeDefined();
  return electron.invoke("undo-playlist-removal", request!.playlistId, request!.token);
};
const playlistFile = (id: string) => profilePath("playlists", `${id}.json`);

/** Invokes a handler that asks the user, answering with the given button. */
const answering = async <T>(button: number, channel: string, ...args: unknown[]) => {
  const result = electron.invoke<T>(channel, ...args);
  const request = await waitFor(() =>
    win.webContents.sentOn<{ id: number; buttons: string[] }>("confirm-request").at(-1),
  );
  electron.send("confirm-response", request.id, button);
  return { result: await result, request };
};

const create = async (name: string, songs: string[] = []) => {
  const p = await electron.invoke<Playlist>("create-playlist", name);
  return songs.length ? electron.invoke<Playlist>("update-playlist", p.id, { songs }) : p;
};

it("removes selected playlist occurrences only when the stored song order still matches", async () => {
  const songs = ["/a.mp3", "/b.mp3", "/a.mp3"];
  const playlist = await create("Repeated songs", songs);
  expect(await electron.invoke("remove-playlist-entries", playlist.id, songs.slice(1), [0])).toBe(
    false,
  );
  expect(await electron.invoke("remove-playlist-entries", playlist.id, songs, [2])).toBe(true);
  expect(await electron.invoke("get-playlist", playlist.id)).toMatchObject({
    songs: songs.slice(0, 2),
  });
  expect(await electron.invoke("remove-playlist-entries", playlist.id, songs, [0])).toBe(false);
});

it("undoes removals at the original positions while keeping newer playlist metadata", async () => {
  const songs = ["/a.mp3", "/b.mp3", "/a.mp3", "/c.mp3", "/b.mp3"];
  const playlist = await create("Mix", songs);
  expect(await electron.invoke("remove-playlist-entries", playlist.id, songs, [0, 4])).toBe(true);
  const request = toasts().at(-1)?.playlistUndo;
  await electron.invoke("update-playlist", playlist.id, { name: "Renamed", sortBy: "title" });
  expect(await undoRemoval(request)).toBe("restored");
  expect(await electron.invoke("get-playlist", playlist.id)).toMatchObject({
    songs,
    name: "Renamed",
    sortBy: "title",
  });
  expect(await undoRemoval(request)).toBe("stale");
});

it("rejects stale or expired Undo after another song edit or a passed deadline", async () => {
  const songs = ["/a.mp3", "/b.mp3", "/c.mp3"];
  const playlist = await create("Mix", songs);
  await electron.invoke("remove-playlist-entries", playlist.id, songs, [0]);
  const request = toasts().at(-1)?.playlistUndo;
  await electron.invoke("update-playlist", playlist.id, { songs: [songs[2], songs[1]] });
  await electron.invoke("update-playlist", playlist.id, { songs: songs.slice(1) });
  expect(await undoRemoval(request)).toBe("stale");
  await electron.invoke("remove-playlist-entries", playlist.id, songs.slice(1), [1]);
  const expired = toasts().at(-1)!.playlistUndo!;
  const now = vi.spyOn(Date, "now").mockReturnValue(expired.expiresAt);
  try {
    expect(await undoRemoval(expired)).toBe("stale");
  } finally {
    now.mockRestore();
  }
  expect(await electron.invoke("get-playlist", playlist.id)).toMatchObject({ songs: [songs[1]] });
});

it("offers no Undo after a failed removal and permits a retry after a failed restore", async () => {
  const songs = ["/a.mp3", "/b.mp3"];
  const playlist = await create("Mix", songs);
  const failWrite = () =>
    vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw Object.assign(new Error("disk failure"), { code: "EIO" });
    });
  let rename = failWrite();
  try {
    expect(await electron.invoke("remove-playlist-entries", playlist.id, songs, [1])).toBe(false);
    expect(toasts().at(-1)?.playlistUndo).toBeUndefined();
  } finally {
    rename.mockRestore();
  }
  expect(await electron.invoke("remove-playlist-entries", playlist.id, songs, [1])).toBe(true);
  rename = failWrite();
  try {
    expect(await undoRemoval()).toBe("write-failed");
  } finally {
    rename.mockRestore();
  }
  expect(await undoRemoval()).toBe("restored");
  expect(await electron.invoke("get-playlist", playlist.id)).toMatchObject({ songs });
});

it("saves a batch of library favorites with one broadcast", async () => {
  const lib = await useLibrary();
  const paths = [
    lib.file("Library A/Album One/01 First Light.mp3"),
    lib.file("Library A/Album One/02 Second Wind.mp3"),
  ];
  const { saveCache } = await import("../../../src/main/services/cacheService");
  saveCache(
    paths.map((path, index) => ({
      path,
      name: "Song",
      hash: String(index),
      isMedia: true,
      isDirectory: false,
    })),
  );
  expect(await electron.invoke("set-favorites", [...paths, paths[1]], true)).toBe(true);
  expect(await electron.invoke("get-favorites")).toEqual(["1", "0"]);
  expect(win.webContents.sentOn("favorites-changed")).toEqual([["1", "0"]]);
  expect(await electron.invoke("set-favorites", paths, false)).toBe(true);
  expect(win.webContents.sentOn("favorites-changed")).toEqual([["1", "0"], []]);
});

describe("saving a queue as a playlist", () => {
  const queuePaths = async () => {
    const lib = await useLibrary();
    const a = lib.file("Library A/Album One/01 First Light.mp3");
    const b = lib.file("Library A/Album One/02 Second Wind.mp3");
    const { saveCache } = await import("../../../src/main/services/cacheService");
    saveCache(
      [a, b].map((path) => ({ path, name: "test.mp3", isDirectory: false, isMedia: true })),
    );
    return { a, b, outside: lib.file("outside.mp3") };
  };

  it("writes one normal playlist with the supplied order and repeats", async () => {
    const { a, b } = await queuePaths();
    const saved = await electron.invoke<{ status: string; playlist: Playlist }>(
      "save-queue-as-playlist",
      "  Late Night  ",
      [b, a, b],
    );
    expect(saved).toMatchObject({
      status: "saved",
      playlist: { name: "Late Night", songs: [b, a, b] },
    });
    expect(await electron.invoke("get-playlists")).toEqual([saved.playlist]);
    expect(JSON.parse(fs.readFileSync(await playlistFile(saved.playlist.id), "utf8"))).toEqual(
      saved.playlist,
    );
    expect(win.webContents.sentOn("playlists-changed")).toHaveLength(1);
    expect(win.webContents.sentOn("confirm-request")).toHaveLength(0);
  });

  it("writes nothing for invalid input, changed eligibility, or a disk failure", async () => {
    const { a, outside } = await queuePaths();
    for (const [name, tracks] of [
      [" ", [a]],
      ["Mix", []],
      ["Mix", ["../song.mp3"]],
      ["Mix", [null]],
    ]) {
      expect(await electron.invoke("save-queue-as-playlist", name, tracks)).toEqual({
        status: "invalid",
      });
    }
    expect(await electron.invoke("save-queue-as-playlist", "Mix", [a, outside, outside])).toEqual({
      status: "library-changed",
      unavailablePaths: [outside],
    });

    const rename = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw Object.assign(new Error("disk failure"), { code: "EIO" });
    });
    try {
      expect(await electron.invoke("save-queue-as-playlist", "Mix", [a])).toEqual({
        status: "write-failed",
      });
    } finally {
      rename.mockRestore();
    }
    expect(fs.readdirSync(await profilePath("playlists"))).toEqual([]);
    expect(win.webContents.sentOn("playlists-changed")).toHaveLength(0);
  });
});

describe("playlist import and export", () => {
  const indexTracks = async () => {
    const lib = await useLibrary();
    const tracks = ["آهنگ یک.mp3", "café.mp3"].map((name) => ({
      name,
      path: lib.file(`Library A/${name}`),
      isDirectory: false,
      isMedia: true,
      metadata: { title: name.split(".")[0], duration: 123 },
    }));
    // Keep the examples in the fixture library with no access to the user's files.
    for (const track of tracks) fs.writeFileSync(track.path, "");
    const { saveCache } = await import("../../../src/main/services/cacheService");
    saveCache(tracks);
    return { tracks, saveCache, file: lib.file };
  };

  const chooseImport = (file: string) =>
    electron.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [file] });
  const chooseExport = (file: string) =>
    electron.dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: file });

  it("round-trips Unicode, spaces and repeats with either path mode", async () => {
    const { tracks, file } = await indexTracks();
    const paths = [tracks[1].path, tracks[0].path, tracks[1].path];
    for (const mode of ["relative", "absolute"]) {
      const destination = file("Favorites.m3u8");
      chooseExport(destination);
      expect(await electron.invoke("export-playlist", "Favorites", paths, mode)).toBe(true);
      const exported = fs.readFileSync(destination, "utf8");
      expect(exported).toContain("#EXTINF:123,آهنگ یک");
      expect(exported).toContain(mode === "relative" ? "./Library A/آهنگ یک.mp3" : tracks[0].path);
      chooseImport(destination);
      expect(await electron.invoke("import-playlist")).toMatchObject({
        name: mode === "relative" ? "Favorites (2)" : "Favorites (3)",
        songs: paths,
      });
    }
    expect(win.webContents.sentOn("playlists-changed")).toHaveLength(2);
  });

  it("reviews unavailable lines while importing a legacy list with file URLs", async () => {
    const { tracks, file } = await indexTracks();
    const list = file("Mix.M3U");
    const content = [
      "#EXTM3U",
      "Library A\\café.mp3",
      "https://example.invalid/track.mp3",
      "gone.mp3",
      pathToFileURL(tracks[0].path).href,
    ].join("\r\n");
    fs.writeFileSync(list, content, "latin1");
    await create("mix");
    chooseImport(list);
    const { result, request } = await answering<Playlist>(0, "import-playlist");
    expect(request).toMatchObject({
      message: expect.stringContaining("2 matched · 2 unavailable"),
      detail: "https://example.invalid/track.mp3\ngone.mp3",
    });
    expect(result).toMatchObject({
      name: "Mix (2)",
      songs: tracks.map((track) => track.path).reverse(),
    });
  });

  it("leaves playlists alone on cancellation, an unavailable list, or an HLS playlist", async () => {
    const { file } = await indexTracks();
    expect(await electron.invoke("import-playlist")).toBeNull();
    const list = file("Stream.m3u8");
    for (const content of ["\uFEFF#EXTM3U\ngone.mp3", "#EXTM3U\n#EXT-X-VERSION:3\nsegment.ts"]) {
      fs.writeFileSync(list, content);
      chooseImport(list);
      expect(await electron.invoke("import-playlist")).toBeNull();
    }
    fs.writeFileSync(list, "\uFEFF#EXTM3U\ngone.mp3\nLibrary A/café.mp3");
    chooseImport(list);
    expect((await answering(1, "import-playlist")).result).toBeNull();
    expect(await electron.invoke("get-playlists")).toEqual([]);
    expect(win.webContents.sentOn("playlists-changed")).toHaveLength(0);
    expect(toasts()).toEqual([
      expect.objectContaining({ message: expect.stringContaining("None") }),
      expect.objectContaining({ message: expect.stringContaining("HLS") }),
    ]);
  });

  it("checks the library again after the user reviews a partial import", async () => {
    const { file, saveCache } = await indexTracks();
    const list = file("Mix.m3u8");
    fs.writeFileSync(list, "Library A/café.mp3\nmissing.mp3\n");
    chooseImport(list);
    const result = electron.invoke("import-playlist");
    const request = await waitFor(() =>
      win.webContents.sentOn<{ id: number }>("confirm-request").at(-1),
    );
    saveCache([]);
    electron.send("confirm-response", request.id, 0);
    expect(await result).toBeNull();
    expect(await electron.invoke("get-playlists")).toEqual([]);
    expect(toasts().at(-1)?.message).toContain("library changed");
  });

  it("checks export inputs and reports skipped tracks and failed writes", async () => {
    const { tracks, file } = await indexTracks();
    const known = tracks[0].path;
    expect(await electron.invoke("export-playlist", "Mix", ["../song.mp3"], "absolute")).toBe(
      false,
    );
    expect(electron.dialog.showSaveDialog).not.toHaveBeenCalled();

    const destination = file("Saved.m3u8");
    fs.writeFileSync(destination, "previous contents");
    expect(await electron.invoke("export-playlist", "Mix", [known], "relative")).toBe(false);
    expect(fs.readFileSync(destination, "utf8")).toBe("previous contents");
    expect(
      (await answering(1, "export-playlist", "Mix", [known, file("missing.mp3")], "relative"))
        .result,
    ).toBe(false);
    expect(electron.dialog.showSaveDialog).toHaveBeenCalledTimes(1);

    chooseExport(file("missing folder/Mix.m3u8"));
    expect(await electron.invoke("export-playlist", "Mix", [known], "relative")).toBe(false);
    expect(toasts().at(-1)?.message).toContain("Couldn't export");
  });

  it("uses a single drive or share for Windows relative paths", async () => {
    const { tracks } = await indexTracks();
    const { relativeTrackPaths } = await import("../../../src/main/services/playlistExchange");
    const songAt = (file: string) => [{ ...tracks[0], path: file }];
    const relative = (destination: string, song: string) =>
      relativeTrackPaths(destination, songAt(song), path.win32);
    expect(relative("C:\\Lists\\Mix.m3u8", "c:\\Music\\Song.mp3")).toEqual(["../Music/Song.mp3"]);
    expect(relative("C:\\Lists\\Mix.m3u8", "D:\\Music\\Song.mp3")).toBeNull();
    expect(relative("\\\\host\\first\\Mix.m3u8", "\\\\host\\second\\Song.mp3")).toBeNull();
  });
});

describe("favorites", () => {
  const favoriteEvents = () => win.webContents.sentOn<string[]>("favorites-changed");
  const list = () => electron.invoke<string[]>("get-favorites");
  const set = (path: unknown, state: unknown) => electron.invoke("set-favorite", path, state);

  it("persists unique IDs in newest-first order and keeps Favorites out of user playlists", async () => {
    const lib = await useLibrary();
    const first = lib.file("Library A/Album One/01 First Light.mp3");
    const second = lib.file("Library A/Album One/02 Second Wind.mp3");
    const tracks = [first, second].map((path, i) => ({
      path,
      name: "test.mp3",
      hash: `stable-${i}`,
      isDirectory: false,
      isMedia: true,
    }));
    const { saveCache } = await import("../../../src/main/services/cacheService");
    saveCache(tracks);
    expect(await list()).toEqual([]);
    expect(await set(first, true)).toBe(true);
    expect(await set(second, true)).toBe(true);
    expect(await set(first, true)).toBe(true);
    expect(await list()).toEqual(["stable-1", "stable-0"]);
    expect(favoriteEvents()).toEqual([["stable-0"], ["stable-1", "stable-0"]]);
    expect(await electron.invoke("get-playlists")).toEqual([]);

    expect(await set(first, false)).toBe(true);
    expect(await set(first, false)).toBe(true);
    expect(await list()).toEqual(["stable-1"]);
    expect(favoriteEvents()).toHaveLength(3);
    // Load the same profile with fresh modules, as on restart.
    electron.ipcMain.removeHandler("take-pending-notifications");
    vi.resetModules();
    expect((await import("../../../src/main/services/favoritesService")).getFavorites()).toEqual([
      "stable-1",
    ]);
  });

  it("rejects non-library paths and keeps favorites unchanged after a failed write", async () => {
    const lib = await useLibrary();
    const original = lib.file("Library A/Album One/01 First Light.mp3");
    const { saveCache } = await import("../../../src/main/services/cacheService");
    saveCache([
      { path: original, name: "song.mp3", hash: "stable", isDirectory: false, isMedia: true },
    ]);
    const traversal =
      path.join(path.dirname(original), "missing") +
      path.sep +
      ".." +
      path.sep +
      path.basename(original);
    for (const target of [lib.file("outside.mp3"), traversal, null]) {
      expect(await set(target, true)).toBe(false);
    }
    expect(await set(original, "true")).toBe(false);
    expect(favoriteEvents()).toEqual([]);
    expect(await set(original, true)).toBe(true);

    const rename = vi.spyOn(fs, "renameSync").mockImplementation(() => {
      throw Object.assign(new Error("disk failure"), { code: "EIO" });
    });
    try {
      expect(await set(original, false)).toBe(false);
    } finally {
      rename.mockRestore();
    }
    expect(await list()).toEqual(["stable"]);
    expect(favoriteEvents()).toEqual([["stable"]]);
    expect(JSON.parse(fs.readFileSync(await profilePath("favorites.json"), "utf8"))).toEqual([
      "stable",
    ]);
  });

  it("follows a song moved, removed and returned through library scans", async () => {
    const lib = await useLibrary();
    const original = lib.file("Library A/Album One/01 First Light.mp3");
    const relocated = path.join(lib.b, "moved.mp3");
    const outside = path.join(lib.root, "offline.mp3");
    const { updateLibrary } = await import("../../../src/main/services/library/libraryUpdater");
    const { getCacheList } = await import("../../../src/main/services/cacheService");
    await updateLibrary();
    const id = getCacheList().find((track) => track.path === original)?.hash;
    expect(id).toBeTruthy();
    expect(await set(original, true)).toBe(true);
    fs.renameSync(original, relocated);
    await updateLibrary();
    expect(getCacheList().find((track) => track.hash === id)?.path).toBe(relocated);
    fs.renameSync(relocated, outside);
    await updateLibrary();
    expect(getCacheList().some((track) => track.hash === id)).toBe(false);
    expect(await list()).toEqual([id]);
    fs.renameSync(outside, relocated);
    await updateLibrary();
    expect(getCacheList().find((track) => track.hash === id)?.path).toBe(relocated);
    expect(await set(relocated, false)).toBe(true);
    expect(await list()).toEqual([]);
  });

  it("uses a dedicated song menu action whose label follows saved membership", async () => {
    const lib = await useLibrary();
    const song: FileItem = {
      path: lib.file("Library A/Album One/01 First Light.mp3"),
      name: "First Light.mp3",
      isDirectory: false,
      isMedia: true,
      hash: "stable",
    };
    const { saveCache } = await import("../../../src/main/services/cacheService");
    const { registerMenuHandlers } = await import("../../../src/main/ipc/menuHandlers");
    saveCache([song]);
    registerMenuHandlers();
    await create("Mix");

    const openMenu = async (track: FileItem, choose?: string) => {
      const result = electron.invoke<ContextMenuAction | null>("show-song-context-menu", track);
      type Item = { label?: string; click?: () => void; submenu?: Item[] };
      const { template, popup } = electron.Menu.buildFromTemplate.mock.results.at(-1)!.value as {
        template: Item[];
        popup: ReturnType<typeof vi.fn>;
      };
      expect(
        template
          .find(({ label }) => label === "Add to Playlist")
          ?.submenu?.map(({ label }) => label),
      ).toEqual(["Mix"]);
      if (choose) template.find(({ label }) => label === choose)!.click!();
      popup.mock.calls[0][0].callback();
      return { result: await result, labels: template.map(({ label }) => label) };
    };
    expect((await openMenu(song, "Add to Favorites")).result).toEqual({
      type: "set-favorite",
      favorited: true,
    });
    expect(await set(song.path, true)).toBe(true);
    expect((await openMenu(song, "Remove from Favorites")).result).toEqual({
      type: "set-favorite",
      favorited: false,
    });
    const external = await openMenu({ ...song, path: lib.file("outside.mp3") });
    expect(external.labels.filter((label) => label?.includes("Favorites"))).toEqual([]);
  });
});

describe("playlist CRUD", () => {
  it("creates, reads, updates and deletes", async () => {
    const created = await create("Road Trip");
    expect(created).toMatchObject({ name: "Road Trip", songs: [] });
    expect(await electron.invoke<Playlist[]>("get-playlists")).toHaveLength(1);

    await new Promise((r) => setTimeout(r, 5));
    const updated = await electron.invoke<Playlist>("update-playlist", created.id, {
      name: "Road Trip 2",
      songs: ["/m/a.mp3"],
    });
    expect(updated).toMatchObject({ name: "Road Trip 2", songs: ["/m/a.mp3"], id: created.id });
    expect(updated.updatedAt > created.updatedAt).toBe(true);
    expect(await electron.invoke("get-playlist", created.id)).toEqual(updated);

    await electron.invoke("delete-playlist", created.id);
    expect(await electron.invoke("get-playlists")).toEqual([]);
    expect(fs.existsSync(`${await playlistFile(created.id)}.bak`)).toBe(false);
    expect(win.webContents.sentOn("playlists-changed").length).toBeGreaterThan(0);
  });

  it("returns null for playlists that don't exist", async () => {
    expect(await electron.invoke("get-playlist", "nope")).toBeNull();
    expect(await electron.invoke("update-playlist", "nope", { name: "x" })).toBeNull();
  });

  it("never touches files outside the playlists folder, whatever id it is given", async () => {
    await seedUserData({ "config.json": { libraryPaths: ["/m"] }, "session.json": { queue: [] } });
    for (const id of ["../config", "..\\config", "../session", "/etc/passwd", ""]) {
      await electron.invoke("delete-playlist", id);
      expect(await electron.invoke("get-playlist", id)).toBeNull();
      expect(await electron.invoke("update-playlist", id, { name: "pwned" })).toBeNull();
    }
    expect(fs.existsSync(await profilePath("config.json"))).toBe(true);
    expect(JSON.parse(fs.readFileSync(await profilePath("session.json"), "utf8"))).toEqual({
      queue: [],
    });
  });

  it("lists playlists newest first and ignores backup, damaged and temp files", async () => {
    await seedUserData({
      "playlists/old.json": {
        id: "old",
        name: "Old",
        songs: [],
        createdAt: "a",
        updatedAt: "2020-01-01",
      },
      "playlists/new.json": {
        id: "new",
        name: "New",
        songs: [],
        createdAt: "a",
        updatedAt: "2026-01-01",
      },
      "playlists/new.json.bak": "{}",
      "playlists/x.json.corrupt": "junk",
      "playlists/y.json.tmp": "junk",
    });
    const lists = await electron.invoke<Playlist[]>("get-playlists");
    expect(lists.map((p) => p.name)).toEqual(["New", "Old"]);
  });
});

describe("damaged playlist files", () => {
  it("are restored from their backup, with a message", async () => {
    const p = await create("Faves", ["/m/a.mp3"]);
    await electron.invoke("update-playlist", p.id, { songs: ["/m/a.mp3", "/m/b.mp3"] }); // .bak = 1 song
    fs.writeFileSync(await playlistFile(p.id), "{ broken");

    const [restored] = await electron.invoke<Playlist[]>("get-playlists");
    expect(restored.songs).toEqual(["/m/a.mp3"]);
    expect(fs.existsSync(`${await playlistFile(p.id)}.corrupt`)).toBe(true);
    expect(toasts().at(-1)!.message).toContain('"Faves" was damaged and has been restored');
  });

  it("are salvaged when there is no backup, keeping the other playlists", async () => {
    await seedUserData({
      "playlists/good.json": {
        id: "good",
        name: "Good",
        songs: [],
        createdAt: "a",
        updatedAt: "a",
      },
      "playlists/bad.json": '{"name": "Half", "songs": ["/m/a.mp3", "/m/b.mp3", "/m/c',
    });
    const lists = await electron.invoke<Playlist[]>("get-playlists");
    const half = lists.find((p) => p.id === "bad")!;
    expect(half).toMatchObject({ name: "Half", songs: ["/m/a.mp3", "/m/b.mp3"] });
    expect(lists.map((p) => p.id).sort()).toEqual(["bad", "good"]);
    expect(toasts().at(-1)!.message).toContain("Recovered 2 songs");
  });

  it("are set aside when nothing can be recovered", async () => {
    await seedUserData({ "playlists/junk.json": "%%%" });
    expect(await electron.invoke("get-playlists")).toEqual([]);
    expect(fs.existsSync(`${await playlistFile("junk")}.corrupt`)).toBe(true);
    expect(toasts().at(-1)!.message).toContain("nothing could be recovered");
  });
});

describe("add-songs-to-playlist", () => {
  it("adds new songs and says so", async () => {
    const p = await create("Mix");
    const updated = await electron.invoke<Playlist>("add-songs-to-playlist", p.id, [
      "/m/a.mp3",
      "/m/b.mp3",
    ]);
    expect(updated.songs).toEqual(["/m/a.mp3", "/m/b.mp3"]);
    expect(toasts().at(-1)).toEqual({ level: "success", message: 'Added 2 songs to "Mix".' });
    expect(win.webContents.sentOn("confirm-request")).toEqual([]);
  });

  it("asks about duplicates: add anyway", async () => {
    const p = await create("Mix", ["/m/a.mp3"]);
    const { result, request } = await answering<Playlist>(0, "add-songs-to-playlist", p.id, [
      "/m/a.mp3",
      "/m/b.mp3",
    ]);
    expect(request.buttons).toEqual(["Add anyway", "Skip duplicates", "Cancel"]);
    expect(result.songs).toEqual(["/m/a.mp3", "/m/a.mp3", "/m/b.mp3"]);
  });

  it("asks about duplicates: skip them", async () => {
    const p = await create("Mix", ["/m/a.mp3"]);
    const { result } = await answering<Playlist>(1, "add-songs-to-playlist", p.id, [
      "/m/a.mp3",
      "/m/b.mp3",
      "/m/b.mp3",
    ]);
    expect(result.songs).toEqual(["/m/a.mp3", "/m/b.mp3"]);
  });

  it("asks about duplicates: cancel adds nothing", async () => {
    const p = await create("Mix", ["/m/a.mp3"]);
    const { result } = await answering<Playlist | null>(2, "add-songs-to-playlist", p.id, [
      "/m/a.mp3",
    ]);
    expect(result).toBeNull();
    expect((await electron.invoke<Playlist>("get-playlist", p.id)).songs).toEqual(["/m/a.mp3"]);
  });

  it("says so when skipping leaves nothing to add", async () => {
    const p = await create("Mix", ["/m/a.mp3"]);
    await answering(1, "add-songs-to-playlist", p.id, ["/m/a.mp3"]);
    expect(toasts().at(-1)).toEqual({ level: "info", message: 'Nothing was added to "Mix".' });
  });
});

describe("remove-playlist-duplicates", () => {
  it("removes repeats after confirmation, keeping the first copy", async () => {
    const p = await create("Mix", ["/m/a.mp3", "/m/b.mp3", "/m/a.mp3"]);
    const { result } = await answering<Playlist>(0, "remove-playlist-duplicates", p.id);
    expect(result.songs).toEqual(["/m/a.mp3", "/m/b.mp3"]);
    expect(await undoRemoval()).toBe("restored");
    expect(await electron.invoke("get-playlist", p.id)).toMatchObject({ songs: p.songs });
  });

  it("does not commit an older list after the confirmation when songs changed", async () => {
    const p = await create("Mix", ["/a.mp3", "/a.mp3"]);
    const attempt = electron.invoke("remove-playlist-duplicates", p.id);
    const request = await waitFor(() =>
      win.webContents.sentOn<{ id: number }>("confirm-request").at(-1),
    );
    const songs = [...p.songs, "/b.mp3"];
    await electron.invoke("update-playlist", p.id, { songs });
    electron.send("confirm-response", request.id, 0);
    expect(await attempt).toBeNull();
    expect(await electron.invoke("get-playlist", p.id)).toMatchObject({ songs });
    expect(toasts().at(-1)?.playlistUndo).toBeUndefined();
  });

  it("changes nothing when cancelled", async () => {
    const p = await create("Mix", ["/m/a.mp3", "/m/a.mp3"]);
    const { result } = await answering<Playlist>(1, "remove-playlist-duplicates", p.id);
    expect(result.songs).toEqual(["/m/a.mp3", "/m/a.mp3"]);
  });

  it("says so when there are no duplicates, without asking", async () => {
    const p = await create("Mix", ["/m/a.mp3"]);
    await electron.invoke("remove-playlist-duplicates", p.id);
    expect(win.webContents.sentOn("confirm-request")).toEqual([]);
    expect(toasts().at(-1)!.message).toBe('"Mix" has no duplicate songs.');
  });
});

describe("replaceSongPaths", () => {
  it("rewrites moved songs and saves only the playlists that changed", async () => {
    const a = await create("A", ["/m/old.mp3", "/m/x.mp3"]);
    const b = await create("B", ["/m/x.mp3"]);
    const { replaceSongPaths } = await import("../../../src/main/ipc/playlistHandlers");
    const bBefore = fs.readFileSync(await playlistFile(b.id), "utf8");
    replaceSongPaths((p) => (p === "/m/old.mp3" ? "/m/new.mp3" : p));
    expect((await electron.invoke<Playlist>("get-playlist", a.id)).songs).toEqual([
      "/m/new.mp3",
      "/m/x.mp3",
    ]);
    expect(fs.readFileSync(await playlistFile(b.id), "utf8")).toBe(bBefore);
  });
});
