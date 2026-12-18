import { contextBridge, ipcRenderer, IpcRendererEvent, webUtils } from "electron";

// Typed as the renderer's contract (types.d.ts → Window.api), so every method here is checked
// against what the UI expects.
type Api = Window["api"];

// Main → renderer events: subscribe and return the unsubscribe function.
const subscribe =
  <T>(channel: string) =>
  (callback: (value: T) => void) => {
    const listener = (_event: IpcRendererEvent, value: T) => callback(value);
    ipcRenderer.on(channel, listener);
    return () => {
      ipcRenderer.removeListener(channel, listener);
    };
  };

const api: Api = {
  selectDirectories: () => ipcRenderer.invoke("select-directories"),
  addLibraryFolders: (folders) => ipcRenderer.invoke("add-library-folders", folders),
  getDirectoryTree: (dirPath) => ipcRenderer.invoke("get-directory-tree", dirPath),
  showSongContextMenu: (song, allowSelect) =>
    ipcRenderer.invoke("show-song-context-menu", song, allowSelect),
  showBulkSongMenu: (options) => ipcRenderer.invoke("show-bulk-song-menu", options),
  showGroupContextMenu: (groupName) => ipcRenderer.invoke("show-group-context-menu", groupName),
  getConfig: () => ipcRenderer.invoke("get-config"),
  updateConfig: (config) => ipcRenderer.invoke("update-config", config),
  getLibraryFiles: () => ipcRenderer.invoke("get-library-files"),
  onLibraryUpdated: subscribe("library-updated"),
  scanDuplicateFiles: () => ipcRenderer.invoke("scan-duplicate-files"),
  cancelDuplicateScan: () => ipcRenderer.invoke("cancel-duplicate-scan"),
  onDuplicateScanProgress: subscribe("duplicate-scan-progress"),
  getUnavailablePlaylistEntries: () => ipcRenderer.invoke("get-unavailable-playlist-entries"),
  removeUnavailablePlaylistEntries: (id, expected, indices) =>
    ipcRenderer.invoke("remove-unavailable-playlist-entries", id, expected, indices),
  refreshLibrary: () => ipcRenderer.invoke("refresh-library"),
  fileExists: (filePath) => ipcRenderer.invoke("file-exists", filePath),
  takePendingNotifications: () => ipcRenderer.invoke("take-pending-notifications"),
  onNotification: subscribe("notification"),
  onConfirmRequest: subscribe("confirm-request"),
  respondToConfirm: (id, response) => ipcRenderer.send("confirm-response", id, response),
  getLibraryScanStatus: () => ipcRenderer.invoke("get-library-scan-status"),
  onLibraryScanStatus: subscribe("library-scan-status"),
  getMetadata: (filePath) => ipcRenderer.invoke("get-metadata", filePath),
  prepareVolumeAnalysis: (file) => ipcRenderer.invoke("prepare-volume-analysis", file),
  storeVolumeAnalysis: (file, revision, gain) =>
    ipcRenderer.invoke("store-volume-analysis", file, revision, gain),
  // Path of a file dropped onto the window (File.path no longer exists since Electron 32). Also
  // lets media:// serve it: outside the library, only files the user dropped can be played.
  getPathForFile: (file) => {
    const filePath = webUtils.getPathForFile(file);
    if (filePath) ipcRenderer.send("allow-dropped-file", filePath);
    return filePath;
  },
  getPlaylists: () => ipcRenderer.invoke("get-playlists"),
  getPlaylist: (id) => ipcRenderer.invoke("get-playlist", id),
  createPlaylist: (name) => ipcRenderer.invoke("create-playlist", name),
  getSmartPlaylistChoices: () => ipcRenderer.invoke("get-smart-playlist-choices"),
  previewSmartPlaylist: (definition) => ipcRenderer.invoke("preview-smart-playlist", definition),
  saveSmartPlaylist: (name, definition, id) =>
    ipcRenderer.invoke("save-smart-playlist", name, definition, id),
  refreshSmartPlaylist: (id) => ipcRenderer.invoke("refresh-smart-playlist", id),
  copySmartPlaylist: (id, name) => ipcRenderer.invoke("copy-smart-playlist", id, name),
  onSmartPlaylistHistoryChanged: (callback) =>
    subscribe<void>("smart-playlist-history-changed")(() => callback()),
  saveQueueAsPlaylist: (name, paths) => ipcRenderer.invoke("save-queue-as-playlist", name, paths),
  importPlaylist: () => ipcRenderer.invoke("import-playlist"),
  exportPlaylist: (name, paths, mode) => ipcRenderer.invoke("export-playlist", name, paths, mode),
  removePlaylistEntries: (id, paths, indices) =>
    ipcRenderer.invoke("remove-playlist-entries", id, paths, indices),
  updatePlaylist: (id, data) => ipcRenderer.invoke("update-playlist", id, data),
  deletePlaylist: (id) => ipcRenderer.invoke("delete-playlist", id),
  addSongsToPlaylist: (id, paths) => ipcRenderer.invoke("add-songs-to-playlist", id, paths),
  removePlaylistDuplicates: (id) => ipcRenderer.invoke("remove-playlist-duplicates", id),
  undoPlaylistRemoval: (id, token) => ipcRenderer.invoke("undo-playlist-removal", id, token),
  onPlaylistsChanged: (callback) => subscribe<void>("playlists-changed")(() => callback()),
  getFavorites: () => ipcRenderer.invoke("get-favorites"),
  setFavorite: (filePath, favorited) => ipcRenderer.invoke("set-favorite", filePath, favorited),
  setFavorites: (paths, favorited) => ipcRenderer.invoke("set-favorites", paths, favorited),
  onFavoritesChanged: subscribe("favorites-changed"),
  writeMetadata: (filePath, tags) => ipcRenderer.invoke("write-metadata", filePath, tags),
  getBulkTagTracks: (paths) => ipcRenderer.invoke("get-bulk-tag-tracks", paths),
  saveBulkTags: (targets, edits) => ipcRenderer.invoke("save-bulk-tags", targets, edits),
  getLyricsState: (filePath) => ipcRenderer.invoke("get-lyrics-state", filePath),
  fetchLyrics: (filePath, revision) => ipcRenderer.invoke("fetch-lyrics", filePath, revision),
  saveLyrics: (filePath, revision, text) =>
    ipcRenderer.invoke("save-lyrics", filePath, revision, text),
  importLrc: () => ipcRenderer.invoke("import-lrc"),
  saveSyncedLyrics: (filePath, revision, lines, plain) =>
    ipcRenderer.invoke("save-synced-lyrics", filePath, revision, lines, plain),
  getArtistInfo: (name) => ipcRenderer.invoke("get-artist-info", name),
  getArtistPictures: () => ipcRenderer.invoke("get-artist-pictures"),
  updateArtistInfo: (name, data) => ipcRenderer.invoke("update-artist-info", name, data),
  selectArtistImage: () => ipcRenderer.invoke("select-artist-image"),
  setArtistPicture: (name, picture) => ipcRenderer.invoke("set-artist-picture", name, picture),
  getAlbumCovers: () => ipcRenderer.invoke("get-album-covers"),
  onArtworkChanged: (callback) => subscribe<void>("artwork-changed")(() => callback()),
  getCoverArtTargets: (scope) => ipcRenderer.invoke("get-cover-art-targets", scope),
  pickCoverArtImage: () => ipcRenderer.invoke("pick-cover-art-image"),
  saveCoverArt: (scope, token, targets) =>
    ipcRenderer.invoke("save-cover-art", scope, token, targets),
  resetAlbumCover: (name) => ipcRenderer.invoke("reset-album-cover", name),
  showFileInFolder: (filePath) => ipcRenderer.invoke("show-file-in-folder", filePath),
  openExternalUrl: (url) => ipcRenderer.invoke("open-external-url", url),
  getSession: () => ipcRenderer.invoke("get-session"),
  saveSession: (data) => ipcRenderer.invoke("save-session", data),
  clearSession: () => ipcRenderer.invoke("clear-session"),
  savePlaybackPosition: (position) => ipcRenderer.send("save-playback-position", position),
  recordPlay: (hash, timestamp) => ipcRenderer.invoke("record-play", hash, timestamp),
  getPlayCounts: () => ipcRenderer.invoke("get-play-counts"),
  getRecentPlays: (limit) => ipcRenderer.invoke("get-recent-plays", limit),
  minimizeWindow: () => ipcRenderer.invoke("window-minimize"),
  maximizeWindow: () => ipcRenderer.invoke("window-maximize-toggle"),
  closeWindow: () => ipcRenderer.invoke("window-close"),
  isMaximized: () => ipcRenderer.invoke("window-is-maximized"),
  onMaximizedChanged: subscribe("window-maximized-changed"),
  enterMiniMode: () => ipcRenderer.invoke("enter-mini-mode"),
  exitMiniMode: () => ipcRenderer.invoke("exit-mini-mode"),
  getWindowBounds: () => ipcRenderer.invoke("get-window-bounds"),
  setWindowPosition: (x, y, width, height) =>
    ipcRenderer.send("set-window-position", x, y, width, height),
};

contextBridge.exposeInMainWorld("api", api);
