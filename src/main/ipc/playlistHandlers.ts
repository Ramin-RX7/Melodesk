import { app, BrowserWindow, dialog, ipcMain, type WebContents } from "electron";
import fs from "fs";
import { readFile } from "fs/promises";
import path from "path";
import crypto from "crypto";

import type { Playlist, PlaylistExportPathMode, SaveQueueResult } from "../../renderer/types";
import {
  smartFields,
  smartRules,
  validSmartDefinition,
  type SmartSource,
} from "../../utils/smartPlaylistRules";
import {
  evaluateSmartPlaylist,
  getSmartChoices,
  smartPlaylistContext,
} from "../services/smartPlaylists";
import { onSmartPlaylistChange, smartPlaylistChanged } from "../services/smartPlaylistEvents";
import { BUILT_IN_PLAYLIST_NAMES } from "../../types/playlist";
import { UNDO_DURATION_MS, type PlaylistUndoResult } from "../../types/undo";
import type { UnavailablePlaylist, UnavailableRemovalResult } from "../../types/libraryHealth";
import { getCache } from "../services/cacheService";
import { getConfig, saveConfig } from "../services/configService";
import { getFavorites, setFavorite, setFavorites } from "../services/favoritesService";
import { askUser } from "../services/confirmService";
import { hashPath } from "../services/hashUtil";
import { setAside, writeJson } from "../services/jsonStore";
import { isSameOrInside } from "../services/library/libraryPaths";
import { updateLibrary } from "../services/library/libraryUpdater";
import { setupWatcher } from "../services/library/libraryWatcher";
import { notify } from "../services/notifyService";
import {
  formatPlaylist,
  getExportTracks,
  isPlaylistExtension,
  matchImportEntries,
  parsePlaylist,
  relativeTrackPaths,
  suggestExportName,
  writePlaylistExport,
} from "../services/playlistExchange";

const PLAYLISTS_DIR = path.join(app.getPath("userData"), "playlists");

type PlaylistRemoval = {
  owner: WebContents;
  token: string;
  expiresAt: number;
  before: string[];
  after: string[];
  timer: ReturnType<typeof setTimeout>;
};

const pendingRemovals = new Map<string, PlaylistRemoval>();
const sameSongs = (left: string[], right: string[]) =>
  left.length === right.length && left.every((song, index) => song === right[index]);

const expireRemoval = (id: string) => {
  const pending = pendingRemovals.get(id);
  if (!pending) return;
  clearTimeout(pending.timer);
  pendingRemovals.delete(id);
};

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
  if (
    "smart" in data &&
    (!data.smart ||
      !validSmartDefinition(data.smart.definition) ||
      !Array.isArray(data.smart.entries) ||
      !data.smart.entries.every(
        (entry) => entry && typeof entry.id === "string" && typeof entry.path === "string",
      ) ||
      !Number.isFinite(data.smart.lastUpdated))
  )
    return null;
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
    if (/"smart"\s*:/.test(text)) {
      notify("error", "A smart playlist could not be recovered. Its original file was kept.");
      return null;
    }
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

export const getRegularPlaylists = () => getAllPlaylists().filter(({ smart }) => !smart);

// Tells every window that playlists changed, so an open playlist page reloads.
const broadcastPlaylistsChanged = () => {
  BrowserWindow.getAllWindows().forEach((win) => win.webContents.send("playlists-changed"));
};

const savePlaylist = (playlist: Playlist) => {
  if (!writeJson(path.join(PLAYLISTS_DIR, `${playlist.id}.json`), playlist, { pretty: true })) {
    return false;
  }
  const pending = pendingRemovals.get(playlist.id);
  if (pending && !sameSongs(playlist.songs, pending.after)) expireRemoval(playlist.id);
  broadcastPlaylistsChanged();
  if (!playlist.smart) smartPlaylistChanged("playlists");
  return true;
};

const savePlaylistRemoval = (
  owner: WebContents,
  before: Playlist,
  songs: string[],
  message: string,
) => {
  const updated = { ...before, songs, updatedAt: new Date().toISOString() };
  if (!savePlaylist(updated)) {
    notify("error", "Couldn't save the playlist. Try again.");
    return null;
  }
  if (!owner.isDestroyed()) {
    const token = crypto.randomUUID();
    const expiresAt = Date.now() + UNDO_DURATION_MS;
    const timer = setTimeout(() => expireRemoval(before.id), UNDO_DURATION_MS);
    timer.unref();
    pendingRemovals.set(before.id, {
      owner,
      token,
      expiresAt,
      before: before.songs,
      after: songs,
      timer,
    });
    owner.send("notification", {
      level: "success",
      message,
      playlistUndo: { playlistId: before.id, token, expiresAt },
    });
  }
  return updated;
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

const importPlaylist = async (sender: WebContents): Promise<Playlist | null> => {
  const owner = BrowserWindow.fromWebContents(sender);
  if (!owner) return null;
  const { canceled, filePaths } = await dialog.showOpenDialog(owner, {
    title: "Import Playlist",
    filters: [{ name: "M3U playlists", extensions: ["m3u", "m3u8"] }],
    properties: ["openFile"],
  });
  const [file] = filePaths;
  if (canceled || !file || sender.isDestroyed()) return null;
  const { name, ext } = path.parse(file);
  const extension = ext.toLowerCase();
  if (!isPlaylistExtension(extension)) {
    notify("error", "Choose an .m3u or .m3u8 playlist.");
    return null;
  }

  const parsed = parsePlaylist(await readFile(file), extension);
  if (parsed.status !== "parsed") {
    notify(
      "error",
      parsed.status === "hls"
        ? "This playlist describes an HLS stream. Choose a playlist of local songs."
        : "This .m3u8 playlist couldn't be read as UTF-8.",
    );
    return null;
  }

  const { songs, skipped } = matchImportEntries(parsed.entries, file);
  if (songs.length === 0) {
    notify(
      "info",
      skipped.length
        ? `None of the ${skipped.length} playlist entries matched songs in your library. Add the music folder to MeloDesk and try again.`
        : "This playlist has no song entries.",
    );
    return null;
  }
  if (skipped.length) {
    const { response } = await askUser(sender, {
      title: "Import Playlist",
      message: `${songs.length} matched · ${skipped.length} unavailable. Review the entries that will be skipped.`,
      detail: skipped.join("\n"),
      buttons: ["Import matched songs", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return null;
  }

  if (sender.isDestroyed()) return null;
  const current = matchImportEntries(parsed.entries, file).songs;
  if (current.length !== songs.length || songs.some((song, index) => song !== current[index])) {
    notify("info", "The library changed while reviewing this playlist. Please import it again.");
    return null;
  }

  const stem = name.trim() || "Imported Playlist";
  const names = new Set(
    [
      ...Object.values(BUILT_IN_PLAYLIST_NAMES),
      ...getAllPlaylists().map((playlist) => playlist.name),
    ].map((name) => name.trim().toLowerCase()),
  );
  let uniqueName = stem;
  for (let suffix = 2; names.has(uniqueName.toLowerCase()); suffix++) {
    uniqueName = `${stem} (${suffix})`;
  }
  const playlist = createPlaylist(uniqueName, songs);
  if (!playlist) notify("error", "Couldn't save the imported playlist. Try again.");
  return playlist;
};

const exportPlaylist = async (
  sender: WebContents,
  name: string,
  paths: string[],
  mode: PlaylistExportPathMode,
): Promise<boolean> => {
  const owner = BrowserWindow.fromWebContents(sender);
  if (!owner) return false;
  const tracks = getExportTracks(paths);
  if (tracks.length === 0) {
    notify("info", "There are no playable songs to export.");
    return false;
  }
  const skipped = paths.length - tracks.length;
  if (skipped) {
    const { response } = await askUser(sender, {
      title: "Export Playlist",
      message: `${tracks.length} playable · ${skipped} unavailable. Export the playable songs?`,
      buttons: ["Export playable songs", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
  }

  const { canceled, filePath } = await dialog.showSaveDialog(owner, {
    title: "Export Playlist",
    defaultPath: suggestExportName(name),
    filters: [{ name: "UTF-8 M3U playlist", extensions: ["m3u8"] }],
    properties: ["showOverwriteConfirmation"],
  });
  if (canceled || !filePath || sender.isDestroyed()) return false;
  const destination = /\.m3u8$/i.test(filePath) ? filePath : `${filePath}.m3u8`;
  if (destination !== filePath && fs.existsSync(destination)) {
    const { response } = await askUser(sender, {
      title: "Replace playlist file?",
      message: `"${path.basename(destination)}" already exists. Replace it?`,
      buttons: ["Replace", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
  }

  const absolute = tracks.map((track) => track.path);
  const relative = mode === "relative" ? relativeTrackPaths(destination, tracks) : null;
  if (mode === "relative" && !relative) {
    const { response } = await askUser(sender, {
      title: "Export Playlist",
      message:
        "Some songs are on a different drive or share. Export this playlist with absolute paths?",
      buttons: ["Use absolute paths", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
  }

  if (sender.isDestroyed()) return false;
  const current = getExportTracks(paths);
  if (current.length !== tracks.length || current.some((track, i) => track.path !== absolute[i])) {
    notify("info", "The library changed while exporting this playlist. Please try again.");
    return false;
  }
  await writePlaylistExport(destination, formatPlaylist(current, relative ?? absolute));
  notify("success", `Exported "${name}" to ${path.basename(destination)}.`);
  return true;
};

// Rewrites song paths in every playlist (songs that were moved or renamed); saves only the
// playlists that changed.
export const replaceSongPaths = (replace: (songPath: string) => string) => {
  let changed = false;
  for (const playlist of getAllPlaylists()) {
    const songs = playlist.songs.map(replace);
    if (!sameSongs(songs, playlist.songs)) {
      if (
        !writeJson(
          path.join(PLAYLISTS_DIR, `${playlist.id}.json`),
          {
            ...playlist,
            songs,
            ...(playlist.smart && {
              smart: {
                ...playlist.smart,
                entries: playlist.smart.entries.map((entry) => ({
                  ...entry,
                  path: replace(entry.path),
                })),
              },
            }),
          },
          { pretty: true },
        )
      )
        continue;
      changed = true;
    }
    const pending = pendingRemovals.get(playlist.id);
    if (pending && sameSongs(playlist.songs, pending.after)) {
      pending.before = pending.before.map(replace);
      pending.after = songs;
    }
  }
  if (changed) {
    broadcastPlaylistsChanged();
    smartPlaylistChanged("playlists");
  }
};

// Song titles for messages (from the library cache), falling back to the file name.
const songNames = (paths: string[]): string[] => {
  const cache = getCache();
  return paths.map((p) => cache[hashPath(p)]?.metadata?.title || path.basename(p));
};

function libraryFolderAvailability() {
  return getConfig().libraryPaths.map((root) => {
    let online = false;
    try {
      online = fs.statSync(root, { throwIfNoEntry: false })?.isDirectory() ?? false;
    } catch {
      // An inaccessible folder is treated as offline as well.
    }
    return { root, online };
  });
}

function unavailablePlaylists(): UnavailablePlaylist[] {
  const cache = getCache();
  const folders = libraryFolderAvailability();
  return getRegularPlaylists().flatMap(({ id, name, songs }) => {
    const entries = songs.flatMap((file, index) => {
      const offline = folders.some(({ root, online }) => !online && isSameOrInside(file, root));
      return offline || !cache[hashPath(file)]?.isMedia ? [{ path: file, index, offline }] : [];
    });
    return entries.length ? [{ id, name, songs, entries }] : [];
  });
}

function canRemoveUnavailable(file: string, folders: ReturnType<typeof libraryFolderAvailability>) {
  if (getCache()[hashPath(file)]?.isMedia) return false;
  const inside = folders.filter(({ root }) => isSameOrInside(file, root));
  if (!inside.length) return true;
  if (inside.some(({ online }) => !online)) return false;
  try {
    // A reconnected or newly restored file may still be waiting for the library scanner.
    return !fs.statSync(file, { throwIfNoEntry: false })?.isFile();
  } catch {
    return false;
  }
}

const offlineLibrary = () => libraryFolderAvailability().some(({ online }) => !online);
const pathsById = () =>
  new Map(Object.values(getCache()).map(({ hash, path }) => [hash ?? hashPath(path), path]));

function presentPlaylist(
  playlist: Playlist,
  sources: Set<string>,
  paths = pathsById(),
  offline = offlineLibrary(),
): Playlist {
  if (!playlist.smart) return playlist;
  const missing = smartRules(playlist.smart.definition.group).some(
    ({ field, value }) => field === "playlist" && !sources.has(String(value)),
  );
  return {
    ...playlist,
    songs: playlist.smart.entries.map((entry) => paths.get(entry.id) ?? entry.path),
    smartOffline: offline,
    smart: missing ? { ...playlist.smart, status: "missing-source" } : playlist.smart,
  };
}

const usesHistory = (definition: NonNullable<Playlist["smart"]>["definition"]) =>
  smartRules(definition.group).some(({ field }) => smartFields[field][2] === "history") ||
  definition.sort.some(({ field }) => ["firstPlayed", "lastPlayed", "playCount"].includes(field));

function registerSmartPlaylists() {
  type Trigger = Parameters<typeof smartPlaylistChanged>[0];
  const pending = new Set<Trigger>();
  const deadlines = new Map<string, number>();
  let batch: ReturnType<typeof setTimeout> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reconnect: ReturnType<typeof setTimeout> | undefined;
  let waitingForLibrary = false;
  let rescanning = false;
  const watchOfflineFolders = () => {
    if (reconnect) return;
    reconnect = setTimeout(() => {
      reconnect = undefined;
      smartPlaylistChanged("all");
    }, 30_000);
    reconnect.unref();
  };
  const scheduleDeadline = () => {
    clearTimeout(timer);
    const next = Math.min(Infinity, ...deadlines.values());
    if (!Number.isFinite(next) || !getConfig().autoUpdateSmartPlaylists) return;
    timer = setTimeout(
      () => smartPlaylistChanged("time"),
      Math.min(2_147_483_647, Math.max(1, next - Date.now())),
    );
    timer.unref();
  };
  const refresh = (playlist: Playlist, context: ReturnType<typeof smartPlaylistContext>) => {
    if (!playlist.smart) return null;
    const now = Date.now();
    const result = evaluateSmartPlaylist(playlist.smart.definition, context, now);
    if (result.missingSources.length) {
      deadlines.delete(playlist.id);
      return null;
    }
    const updated: Playlist = {
      ...playlist,
      songs: result.entries.map(({ path }) => path),
      smart: { ...playlist.smart, entries: result.entries, lastUpdated: now, status: "ready" },
    };
    if (!savePlaylist(updated)) {
      deadlines.delete(playlist.id);
      return null;
    }
    deadlines.set(playlist.id, result.nextUpdate);
    return updated;
  };

  onSmartPlaylistChange((trigger) => {
    pending.add(trigger);
    if (batch) return;
    batch = setTimeout(() => {
      batch = undefined;
      const changes = new Set(pending);
      pending.clear();
      const autoUpdate = getConfig().autoUpdateSmartPlaylists;
      const offline = offlineLibrary();
      if (offline) waitingForLibrary = true;
      if (!autoUpdate || offline) {
        deadlines.clear();
        clearTimeout(timer);
        clearTimeout(reconnect);
        reconnect = undefined;
        if (autoUpdate && getAllPlaylists().some(({ smart }) => smart)) watchOfflineFolders();
        if (changes.has("library") || changes.has("settings") || changes.has("all"))
          broadcastPlaylistsChanged();
        return;
      }
      if (waitingForLibrary && !changes.has("library")) {
        if (rescanning) return;
        rescanning = true;
        void setupWatcher()
          .catch(console.error)
          .then(() => updateLibrary())
          .finally(() => {
            rescanning = false;
            if (waitingForLibrary) watchOfflineFolders();
          });
        return;
      }
      waitingForLibrary = false;
      clearTimeout(reconnect);
      reconnect = undefined;
      const playlists = getAllPlaylists();
      const candidates = playlists.filter(({ id, smart }) => {
        if (!smart) return false;
        if (
          changes.has("all") ||
          changes.has("settings") ||
          changes.has("library") ||
          (changes.has("time") && (deadlines.get(id) ?? Infinity) <= Date.now())
        )
          return true;
        if (changes.has("history") && usesHistory(smart.definition)) return true;
        return smartRules(smart.definition.group).some(({ field }) =>
          changes.has(smartFields[field][2] as SmartSource),
        );
      });
      for (const id of deadlines.keys()) {
        if (!playlists.some((playlist) => playlist.id === id)) deadlines.delete(id);
      }
      if (candidates.length) {
        const context = smartPlaylistContext(
          playlists,
          candidates.some(({ smart }) => usesHistory(smart!.definition)),
        );
        for (const playlist of candidates) refresh(playlist, context);
      }
      scheduleDeadline();
    }, 100);
    batch.unref();
  });

  ipcMain.handle("get-smart-playlist-choices", () => getSmartChoices(getAllPlaylists()));
  ipcMain.handle("preview-smart-playlist", (_event, definition: unknown) => {
    if (!validSmartDefinition(definition)) return null;
    const context = smartPlaylistContext(getAllPlaylists(), usesHistory(definition));
    const result = evaluateSmartPlaylist(definition, context);
    return {
      total: result.total,
      count: result.entries.length,
      paths: result.entries.slice(0, 100).map(({ path }) => path),
      missingSources: result.missingSources,
      nextUpdate: Number.isFinite(result.nextUpdate) ? result.nextUpdate : undefined,
    };
  });
  ipcMain.handle(
    "save-smart-playlist",
    (_event, name: unknown, definition: unknown, id: unknown) => {
      if (typeof name !== "string" || !name.trim() || !validSmartDefinition(definition))
        return null;
      const existing = id === undefined ? null : findPlaylist(id);
      if (id !== undefined && !existing?.smart) return null;
      const now = new Date().toISOString();
      const playlist: Playlist = {
        id: existing?.id ?? crypto.randomUUID(),
        name: name.trim(),
        description: existing?.description,
        songs: existing?.songs ?? [],
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
        smart: {
          definition,
          entries: existing?.smart?.entries ?? [],
          lastUpdated: existing?.smart?.lastUpdated ?? 0,
          status: "pending",
        },
      };
      const offline = offlineLibrary();
      if (offline) smartPlaylistChanged("settings");
      if (existing && (!getConfig().autoUpdateSmartPlaylists || offline))
        return savePlaylist(playlist) ? playlist : null;
      const updated = refresh(
        playlist,
        smartPlaylistContext(getAllPlaylists(), usesHistory(definition)),
      );
      scheduleDeadline();
      return updated;
    },
  );
  ipcMain.handle("refresh-smart-playlist", (_event, id: unknown) => {
    const playlist = findPlaylist(id);
    if (!playlist?.smart) return null;
    if (offlineLibrary()) smartPlaylistChanged("settings");
    const updated = refresh(
      playlist,
      smartPlaylistContext(getAllPlaylists(), usesHistory(playlist.smart.definition)),
    );
    scheduleDeadline();
    return updated;
  });
  ipcMain.handle("copy-smart-playlist", (_event, id: unknown, name: unknown) => {
    const playlist = findPlaylist(id);
    if (!playlist?.smart || typeof name !== "string" || !name.trim()) return null;
    const paths = pathsById();
    return createPlaylist(
      name.trim(),
      playlist.smart.entries.map((entry) => paths.get(entry.id) ?? entry.path),
    );
  });
}

export function setupPlaylistHandlers() {
  if (!fs.existsSync(PLAYLISTS_DIR)) {
    fs.mkdirSync(PLAYLISTS_DIR, { recursive: true });
  }
  registerSmartPlaylists();
  ipcMain.handle("get-playlists", () => {
    const playlists = getAllPlaylists();
    if (!playlists.some(({ smart }) => smart)) return playlists;
    const sources = new Set(playlists.filter(({ smart }) => !smart).map(({ id }) => id));
    const paths = pathsById();
    const offline = offlineLibrary();
    return playlists.map((playlist) => presentPlaylist(playlist, sources, paths, offline));
  });
  ipcMain.handle("get-unavailable-playlist-entries", () => unavailablePlaylists());
  ipcMain.handle(
    "remove-unavailable-playlist-entries",
    ({ sender }, id: unknown, expected: unknown, indices: unknown): UnavailableRemovalResult => {
      const playlist = findPlaylist(id);
      if (
        !playlist ||
        playlist.smart ||
        !Array.isArray(expected) ||
        !sameSongs(playlist.songs, expected)
      )
        return "changed";
      if (
        !Array.isArray(indices) ||
        !indices.length ||
        indices.some(
          (index) => !Number.isInteger(index) || index < 0 || index >= playlist.songs.length,
        )
      )
        return "failed";
      const removed = new Set<number>(indices);
      const folders = libraryFolderAvailability();
      if ([...removed].some((index) => !canRemoveUnavailable(playlist.songs[index], folders)))
        return "changed";
      return savePlaylistRemoval(
        sender,
        playlist,
        playlist.songs.filter((_, index) => !removed.has(index)),
        `Removed ${removed.size} unavailable ${removed.size === 1 ? "entry" : "entries"} from “${playlist.name}”.`,
      )
        ? "removed"
        : "failed";
    },
  );

  ipcMain.handle("get-favorites", () => getFavorites());
  ipcMain.handle("set-favorite", (_event, filePath: unknown, favorited: unknown) => {
    return applyFavoritesChange(setFavorite(filePath, favorited));
  });
  ipcMain.handle("set-favorites", (_event, paths: unknown, favorited: unknown) =>
    applyFavoritesChange(setFavorites(paths, favorited)),
  );
  function applyFavoritesChange(result: ReturnType<typeof setFavorite>) {
    if (result === "changed") {
      smartPlaylistChanged("favorites");
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send("favorites-changed", getFavorites());
      }
    }
    return result !== "failed";
  }

  ipcMain.handle(
    "remove-playlist-entries",
    ({ sender }, id: unknown, expected: unknown, indices: unknown) => {
      const playlist = findPlaylist(id);
      if (
        !Array.isArray(expected) ||
        !Array.isArray(indices) ||
        !indices.length ||
        [...indices].some((i) => !Number.isInteger(i) || i < 0 || i >= expected.length)
      )
        return false;
      if (!playlist || playlist.smart || !sameSongs(playlist.songs, expected)) {
        notify("info", "This playlist changed. Choose the songs to remove again.");
        return false;
      }
      const removed = new Set(indices);
      return !!savePlaylistRemoval(
        sender,
        playlist,
        playlist.songs.filter((_, i) => !removed.has(i)),
        `Removed ${removed.size} ${removed.size === 1 ? "song" : "songs"} from "${playlist.name}".`,
      );
    },
  );

  ipcMain.handle(
    "undo-playlist-removal",
    ({ sender }, id: unknown, token: unknown): PlaylistUndoResult => {
      if (!isPlaylistId(id)) return "stale";
      const pending = pendingRemovals.get(id);
      if (!pending || pending.owner !== sender || pending.token !== token) return "stale";
      if (Date.now() >= pending.expiresAt) {
        expireRemoval(id);
        return "stale";
      }
      const playlist = findPlaylist(id);
      if (
        !playlist ||
        playlist.smart ||
        pendingRemovals.get(id) !== pending ||
        !sameSongs(playlist.songs, pending.after)
      ) {
        expireRemoval(id);
        return "stale";
      }
      return savePlaylist({
        ...playlist,
        songs: pending.before,
        updatedAt: new Date().toISOString(),
      })
        ? "restored"
        : "write-failed";
    },
  );

  ipcMain.handle("get-playlist", (_event, id: string) => {
    const playlist = findPlaylist(id);
    return playlist?.smart
      ? presentPlaylist(playlist, new Set(getRegularPlaylists().map((source) => source.id)))
      : playlist;
  });

  ipcMain.handle("create-playlist", (_event, name: unknown) =>
    typeof name === "string" && name.trim() ? createPlaylist(name.trim()) : null,
  );

  const activeTransfers = new WeakSet<WebContents>();
  const transfer = async <T>(
    sender: WebContents,
    action: "import" | "export",
    run: () => Promise<T>,
    fallback: T,
  ): Promise<T> => {
    if (activeTransfers.has(sender)) return fallback;
    activeTransfers.add(sender);
    try {
      return await run();
    } catch (error) {
      console.error(`Couldn't ${action} playlist:`, error);
      notify("error", `Couldn't ${action} the playlist. Check the file location and try again.`);
      return fallback;
    } finally {
      activeTransfers.delete(sender);
    }
  };
  ipcMain.handle("import-playlist", ({ sender }) =>
    transfer(sender, "import", () => importPlaylist(sender), null),
  );
  ipcMain.handle("export-playlist", ({ sender }, name: unknown, paths: unknown, mode: unknown) => {
    if (
      typeof name !== "string" ||
      !name.trim() ||
      !Array.isArray(paths) ||
      !paths.every(
        (file) => typeof file === "string" && path.isAbsolute(file) && !file.includes("\0"),
      ) ||
      (mode !== "relative" && mode !== "absolute")
    ) {
      return false;
    }
    return transfer(
      sender,
      "export",
      () => exportPlaylist(sender, name.trim(), paths, mode),
      false,
    );
  });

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
        if (
          !data ||
          typeof data !== "object" ||
          Object.keys(data).some(
            (key) =>
              !(
                existing.smart
                  ? ["name", "description"]
                  : ["name", "description", "songs", "sortBy", "sortDescending"]
              ).includes(key),
          )
        )
          return null;
        const updated: Playlist = {
          ...existing,
          ...data,
          updatedAt: new Date().toISOString(),
        };
        return savePlaylist(updated) ? updated : null;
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
      expireRemoval(id);
      const config = getConfig();
      if (config.pinnedPlaylistIds.includes(id)) {
        saveConfig({
          ...config,
          pinnedPlaylistIds: config.pinnedPlaylistIds.filter((pin) => pin !== id),
        });
      }
      broadcastPlaylistsChanged();
      smartPlaylistChanged("playlists");
    } catch (error) {
      console.error("Failed to delete playlist:", error);
      throw error;
    }
  });

  // Adds songs to a playlist. Songs already in it (or picked twice) are duplicates: the user
  // chooses to add them anyway, skip them, or cancel. Resolves to the playlist (null if cancelled).
  ipcMain.handle("add-songs-to-playlist", async (event, id: string, paths: string[]) => {
    const playlist = findPlaylist(id);
    if (playlist?.smart) return null;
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
    const current = findPlaylist(id);
    if (!current || current.smart || !sameSongs(current.songs, playlist.songs)) {
      notify("info", "This playlist changed. Try adding the songs again.");
      return null;
    }
    const updated = {
      ...current,
      songs: [...current.songs, ...toAdd],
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
    if (!playlist || playlist.smart) return null;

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

    const current = findPlaylist(id);
    if (!current || current.smart || !sameSongs(current.songs, playlist.songs)) {
      notify("info", "This playlist changed. Try removing duplicates again.");
      return null;
    }
    return savePlaylistRemoval(
      event.sender,
      current,
      songs,
      `Removed ${removed} duplicate song${removed === 1 ? "" : "s"} from "${current.name}".`,
    );
  });
}
