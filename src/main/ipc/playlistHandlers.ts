import { app, BrowserWindow, ipcMain } from "electron";
import fs from "fs";
import path from "path";
import crypto from "crypto";

import type { SaveQueueResult } from "../../renderer/types";
import { getCache } from "../services/cacheService";
import { getConfig } from "../services/configService";
import { getFavorites, setFavorite, setFavorites } from "../services/favoritesService";
import { askUser } from "../services/confirmService";
import { hashPath } from "../services/hashUtil";
import { setAside, writeJson } from "../services/jsonStore";
import { isSameOrInside } from "../services/library/libraryPaths";
import { notify } from "../services/notifyService";

const PLAYLISTS_DIR = path.join(app.getPath("userData"), "playlists");

interface Playlist {
  id: string;
  name: string;
  description?: string;
  songs: string[];
  sortBy?: "custom" | "title" | "artist" | "duration";
  sortDescending?: boolean;
  createdAt: string;
  updatedAt: string;
}

const STRING_LITERAL = String.raw`"(?:[^"\\]|\\.)*"`;

// Value of `"key": "..."` in possibly broken JSON text.
const salvageString = (text: string, key: string): string | undefined => {
  const match = text.match(new RegExp(`"${key}"\\s*:\\s*(${STRING_LITERAL})`));
  try {
    return match ? JSON.parse(match[1]) : undefined;
  } catch {
    return undefined;
  }
};

// Every complete string in `"key": [ ... ]`, stopping at the end of the array or where the
// text is cut off.
const salvageStringArray = (text: string, key: string): string[] => {
  const start = text.search(new RegExp(`"${key}"\\s*:\\s*\\[`));
  if (start < 0) return [];
  const body = text.slice(text.indexOf("[", start) + 1);
  const token = new RegExp(String.raw`\s*,?\s*(${STRING_LITERAL})`, "y");
  const values: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = token.exec(body))) {
    try {
      values.push(JSON.parse(match[1]));
    } catch {
      break;
    }
  }
  return values;
};

// Fills in fields a hand-edited or older file may lack; null if it isn't a playlist at all.
const normalizePlaylist = (value: unknown, id: string): Playlist | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Partial<Playlist>;
  const now = new Date().toISOString();
  return {
    ...data,
    id,
    name: typeof data.name === "string" && data.name ? data.name : "Untitled playlist",
    songs: Array.isArray(data.songs)
      ? data.songs.filter((s: unknown) => typeof s === "string")
      : [],
    createdAt: data.createdAt ?? now,
    updatedAt: data.updatedAt ?? now,
  };
};

// Last good version of a playlist (written by writeJson), or null.
const readBackup = (filePath: string, id: string): Playlist | null => {
  try {
    return normalizePlaylist(JSON.parse(fs.readFileSync(`${filePath}.bak`, "utf-8")), id);
  } catch {
    return null;
  }
};

// Reads one playlist file. A damaged file is set aside as .corrupt (it no longer ends in .json,
// so it isn't loaded again) and the playlist is restored from its .bak backup; without a usable
// backup, the name, description and every complete song path are salvaged from the damaged
// text. Either way the result is saved and the user is told what happened.
const loadPlaylistFile = (fileName: string): Playlist | null => {
  const filePath = path.join(PLAYLISTS_DIR, fileName);
  const id = path.basename(fileName, ".json");
  let text: string;
  try {
    text = fs.readFileSync(filePath, "utf-8");
  } catch (error) {
    console.error(`Failed to read playlist ${fileName}:`, error);
    return null;
  }

  try {
    const playlist = normalizePlaylist(JSON.parse(text), id);
    if (playlist) return playlist;
  } catch {
    // Not valid JSON: fall through to recovery.
  }

  try {
    const backup = setAside(filePath);

    const fromBackup = readBackup(filePath, id);
    if (fromBackup) {
      savePlaylist(fromBackup);
      notify(
        "error",
        `The playlist "${fromBackup.name}" was damaged and has been restored from its backup. The damaged copy was kept as ${backup}.`,
      );
      return fromBackup;
    }

    const name = salvageString(text, "name");
    const songs = salvageStringArray(text, "songs");
    if (!name && songs.length === 0) {
      notify(
        "error",
        `A playlist file (${fileName}) was damaged and nothing could be recovered from it. It was kept as ${backup}.`,
      );
      return null;
    }

    const recovered = normalizePlaylist(
      { name, description: salvageString(text, "description"), songs },
      id,
    )!;
    recovered.updatedAt = new Date().toISOString();
    savePlaylist(recovered);
    notify(
      "error",
      `The playlist "${recovered.name}" was damaged. Recovered ${songs.length} song${songs.length === 1 ? "" : "s"}; the original file was kept as ${backup}.`,
    );
    return recovered;
  } catch (error) {
    console.error(`Failed to recover playlist ${fileName}:`, error);
    return null;
  }
};

// Playlist ids come from the page, so they must never point outside the playlists folder
// ("../config" would otherwise reach config.json). Generated ids are UUIDs.
const isPlaylistId = (id: unknown): id is string => typeof id === "string" && /^[\w-]+$/.test(id);

// The playlist with this id, or null if the id is invalid or there is no such playlist.
const findPlaylist = (id: unknown): Playlist | null =>
  isPlaylistId(id) && fs.existsSync(path.join(PLAYLISTS_DIR, `${id}.json`))
    ? loadPlaylistFile(`${id}.json`)
    : null;

export const getAllPlaylists = (): Playlist[] => {
  let files: string[];
  try {
    files = fs.readdirSync(PLAYLISTS_DIR).filter((f) => f.endsWith(".json"));
  } catch (error) {
    console.error("Failed to read playlists:", error);
    return [];
  }
  return files
    .map(loadPlaylistFile)
    .filter((p): p is Playlist => p !== null)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
};

// Tells every window that playlists changed, so an open playlist page reloads.
const broadcastPlaylistsChanged = () => {
  BrowserWindow.getAllWindows().forEach((win) => win.webContents.send("playlists-changed"));
};

const savePlaylist = (playlist: Playlist) => {
  if (!writeJson(path.join(PLAYLISTS_DIR, `${playlist.id}.json`), playlist, { pretty: true })) {
    return false;
  }
  broadcastPlaylistsChanged();
  return true;
};

const createPlaylist = (name: string, songs: string[] = []) => {
  const now = new Date().toISOString();
  const playlist: Playlist = {
    id: crypto.randomUUID(),
    name,
    songs,
    createdAt: now,
    updatedAt: now,
  };
  return savePlaylist(playlist) ? playlist : null;
};

// Rewrites song paths in every playlist (songs that were moved or renamed); saves only the
// playlists that changed.
export const replaceSongPaths = (replace: (songPath: string) => string) => {
  let changed = false;
  for (const playlist of getAllPlaylists()) {
    const songs = playlist.songs.map(replace);
    if (songs.every((song, i) => song === playlist.songs[i])) continue;
    writeJson(
      path.join(PLAYLISTS_DIR, `${playlist.id}.json`),
      { ...playlist, songs },
      { pretty: true },
    );
    changed = true;
  }
  if (changed) broadcastPlaylistsChanged();
};

// Song titles for messages (from the library cache), falling back to the file name.
const songNames = (paths: string[]): string[] => {
  const cache = getCache();
  return paths.map((p) => cache[hashPath(p)]?.metadata?.title || path.basename(p));
};

export function setupPlaylistHandlers() {
  if (!fs.existsSync(PLAYLISTS_DIR)) {
    fs.mkdirSync(PLAYLISTS_DIR, { recursive: true });
  }
  ipcMain.handle("get-playlists", () => {
    return getAllPlaylists();
  });

  ipcMain.handle("get-favorites", () => getFavorites());
  ipcMain.handle("set-favorite", (_event, filePath: unknown, favorited: unknown) => {
    return applyFavoritesChange(setFavorite(filePath, favorited));
  });
  ipcMain.handle("set-favorites", (_event, paths: unknown, favorited: unknown) =>
    applyFavoritesChange(setFavorites(paths, favorited)),
  );
  function applyFavoritesChange(result: ReturnType<typeof setFavorite>) {
    if (result === "changed") {
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send("favorites-changed", getFavorites());
      }
    }
    return result !== "failed";
  }

  ipcMain.handle(
    "remove-playlist-entries",
    (_event, id: unknown, expected: unknown, indices: unknown) => {
      const playlist = findPlaylist(id);
      if (
        !playlist ||
        !Array.isArray(expected) ||
        expected.length !== playlist.songs.length ||
        playlist.songs.some((song, i) => song !== expected[i]) ||
        !Array.isArray(indices) ||
        !indices.length ||
        [...indices].some((i) => !Number.isInteger(i) || i < 0 || i >= playlist.songs.length)
      )
        return false;
      const removed = new Set(indices);
      return savePlaylist({
        ...playlist,
        songs: playlist.songs.filter((_, i) => !removed.has(i)),
        updatedAt: new Date().toISOString(),
      });
    },
  );

  ipcMain.handle("get-playlist", (_event, id: string) => {
    return findPlaylist(id);
  });

  ipcMain.handle("create-playlist", (_event, name: unknown) =>
    typeof name === "string" && name.trim() ? createPlaylist(name.trim()) : null,
  );

  ipcMain.handle(
    "save-queue-as-playlist",
    (_event, name: unknown, paths: unknown): SaveQueueResult => {
      if (typeof name !== "string" || !name.trim() || !Array.isArray(paths) || !paths.length) {
        return { status: "invalid" };
      }

      const cache = getCache();
      const roots = getConfig().libraryPaths;
      const unavailablePaths = new Set<string>();
      const songs: string[] = [];
      for (const entry of paths) {
        if (typeof entry !== "string" || !path.isAbsolute(entry) || entry.includes("\0")) {
          return { status: "invalid" };
        }
        const track = cache[hashPath(entry)];
        if (
          track?.isMedia &&
          !track.isDirectory &&
          roots.some((root) => isSameOrInside(track.path, root))
        ) {
          songs.push(track.path);
        } else {
          unavailablePaths.add(entry);
        }
      }
      if (unavailablePaths.size) {
        return { status: "library-changed", unavailablePaths: [...unavailablePaths] };
      }
      const playlist = createPlaylist(name.trim(), songs);
      return playlist ? { status: "saved", playlist } : { status: "write-failed" };
    },
  );

  ipcMain.handle(
    "update-playlist",
    (
      _event,
      id: string,
      data: Partial<Pick<Playlist, "name" | "songs" | "description" | "sortBy" | "sortDescending">>,
    ) => {
      try {
        const existing = findPlaylist(id);
        if (!existing) return null;
        const updated: Playlist = {
          ...existing,
          ...data,
          updatedAt: new Date().toISOString(),
        };
        savePlaylist(updated);
        return updated;
      } catch (error) {
        console.error("Failed to update playlist:", error);
        return null;
      }
    },
  );

  ipcMain.handle("delete-playlist", (_event, id: string) => {
    if (!isPlaylistId(id)) return;
    const filePath = path.join(PLAYLISTS_DIR, `${id}.json`);
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
      fs.rmSync(`${filePath}.bak`, { force: true });
      broadcastPlaylistsChanged();
    } catch (error) {
      console.error("Failed to delete playlist:", error);
    }
  });

  // Adds songs to a playlist. Songs already in it (or picked twice) are duplicates: the user
  // chooses to add them anyway, skip them, or cancel. Resolves to the playlist (null if cancelled).
  ipcMain.handle("add-songs-to-playlist", async (event, id: string, paths: string[]) => {
    const playlist = findPlaylist(id);
    if (!playlist || paths.length === 0) return playlist;

    const seen = new Set(playlist.songs);
    const unique: string[] = [];
    const duplicates: string[] = [];
    for (const p of paths) {
      if (seen.has(p)) duplicates.push(p);
      else {
        seen.add(p);
        unique.push(p);
      }
    }

    let toAdd = paths;
    if (duplicates.length > 0) {
      const names = songNames(duplicates);
      const listed = names.slice(0, 10).join("\n") + (names.length > 10 ? "\n…" : "");
      const { response } = await askUser(event.sender, {
        buttons: ["Add anyway", "Skip duplicates", "Cancel"],
        defaultId: 1,
        cancelId: 2,
        title: "Add to playlist",
        message:
          paths.length === 1
            ? `"${names[0]}" is already in "${playlist.name}".`
            : `${duplicates.length} of the ${paths.length} songs ${duplicates.length === 1 ? "is" : "are"} already in "${playlist.name}".`,
        // The message already names a single song; several are listed here.
        detail: `${paths.length === 1 ? "" : `${listed}\n\n`}Add ${duplicates.length === 1 ? "it" : "them"} again anyway, or skip ${duplicates.length === 1 ? "it" : "them"}?`,
      });
      if (response === 2) return null;
      if (response === 1) toAdd = unique;
    }

    if (toAdd.length === 0) {
      notify("info", `Nothing was added to "${playlist.name}".`);
      return playlist;
    }
    const updated = {
      ...playlist,
      songs: [...playlist.songs, ...toAdd],
      updatedAt: new Date().toISOString(),
    };
    if (!savePlaylist(updated)) {
      notify("error", "Couldn't save the playlist. Try again.");
      return null;
    }
    notify(
      "success",
      toAdd.length === 1
        ? `Added "${songNames(toAdd)[0]}" to "${playlist.name}".`
        : `Added ${toAdd.length} songs to "${playlist.name}".`,
    );
    return updated;
  });

  // Removes repeated songs from a playlist (keeping the first copy of each) after confirmation.
  ipcMain.handle("remove-playlist-duplicates", async (event, id: string) => {
    const playlist = findPlaylist(id);
    if (!playlist) return null;

    const songs = [...new Set(playlist.songs)];
    const removed = playlist.songs.length - songs.length;
    if (removed === 0) {
      notify("info", `"${playlist.name}" has no duplicate songs.`);
      return playlist;
    }

    const { response } = await askUser(event.sender, {
      buttons: ["Remove duplicates", "Cancel"],
      defaultId: 0,
      cancelId: 1,
      title: "Remove duplicates",
      message: `Remove ${removed} duplicate song${removed === 1 ? "" : "s"} from "${playlist.name}"?`,
      detail: "The first copy of each song is kept.",
    });
    if (response !== 0) return playlist;

    const updated = { ...playlist, songs, updatedAt: new Date().toISOString() };
    savePlaylist(updated);
    notify(
      "success",
      `Removed ${removed} duplicate song${removed === 1 ? "" : "s"} from "${playlist.name}".`,
    );
    return updated;
  });
}
