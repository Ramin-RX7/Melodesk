import { Keybindings } from "../utils/keybindings";
import type { TrackReplayGain } from "../utils/replayGain";
import type { VolumeAnalysisRequest, VolumeAnalysisResult } from "../types/volumeAnalysis";
import type { HomePreferences } from "../types/homeLayout";
import type {
  SmartChoices,
  SmartDefinition,
  SmartPreview,
  SmartState,
} from "../utils/smartPlaylistRules";
import type {
  DuplicateProgress,
  DuplicateScanResult,
  UnavailablePlaylist,
  UnavailableRemovalResult,
} from "../types/libraryHealth";

export interface Appearance {
  /** Id of the selected built-in theme (the base palette). */
  themeId: string;
  /** Per-role color deviations, merged over the selected theme's palette. */
  colors: Record<string, string>;
}

export interface UserConfig extends HomePreferences {
  doubleClickToPlay: boolean;
  libraryPaths: string[];
  minSongsForAlbum: number;
  themeColor: string;
  volume: number;
  normalizeVolume: boolean;
  autoUpdateSmartPlaylists: boolean;
  gaplessPlayback: boolean;
  crossfadeSeconds: number;
  pauseFadeMs: number;
  removeCurrentSongBehavior: "prevent" | "play-next";
  showSongSelectMenu: boolean;
  restoreSession: boolean;
  searchResultsPerCategory: number;
  navigationHistorySize: number;
  playCountThresholdPercent: number;
  homeItemLimit: number;
  appearance: Appearance;
  keybindings: Keybindings;
  equalizerEnabled: boolean;
  equalizerPreset: string;
  equalizerBands: number[];
}

export interface WindowBounds {
  width: number;
  height: number;
  x?: number;
  y?: number;
  isMaximized?: boolean;
}

export interface SessionData {
  currentTrackPath: string | null;
  queue: string[];
  shuffledQueue: string[];
  currentIndex: number;
  isShuffle: boolean;
  repeatMode: "none" | "one" | "all";
  /**
   * The queue was reordered by hand (the order is in `shuffledQueue`): the mode it was in before
   * ("normal" or "shuffle"), or null.
   */
  customOrder?: "normal" | "shuffle" | null;
  /** Playback position (seconds) in the current track; restored on launch. */
  position?: number;
  windowBounds?: WindowBounds;
  miniWindowBounds?: WindowBounds;
  /** Last folder picked with "Add Folder"; the next picker opens in its parent folder. */
  lastPickedFolder?: string;
  /** Last image picked as an artist picture; the next picker opens in its folder. */
  lastPickedImage?: string;
}
export interface ArtistInfo {
  name: string;
  bio?: string;
  picture?: string;
}

export type CoverArtScope = { type: "song"; path: string } | { type: "album"; name: string };
export type CoverArtTarget = { track: FileItem; revision?: string; unavailable?: string };
export type CoverArtSelection = { path: string; revision: string };
export type CoverArtTargets = { tracks: CoverArtTarget[]; mixedArtists: boolean };
export type CoverArtImage = { token: string; preview: string };
export type CoverArtResult = {
  results: ({
    path: string;
  } & (
    | { status: "saved"; track: FileItem }
    | { status: "changed" | "unsupported-tag" | "write-failed" }
  ))[];
  albumCover?: "saved" | "write-failed";
};

export interface FileItem {
  name: string;
  path: string;
  isDirectory: boolean;
  isMedia: boolean;
  hash?: string;
  /** File modification time (ms) when it was last scanned; unchanged files skip re-parsing. */
  mtime?: number;
  children?: FileItem[];
  metadata?: {
    title?: string;
    artist?: string;
    albumArtist?: string;
    artists?: string[];
    album?: string;
    genre?: string[];
    duration?: number;
    channels?: number;
    picture?: string;
    year?: number;
    trackNumber?: number;
    fileSize?: number;
    format?: string;
    bitrate?: number;
    bpm?: number;
    lyrics?: string;
    hasSyncedLyrics?: boolean;
    hasVideo?: boolean;
    streamCodecs?: string[];
    /** Null records that the file's tags were read and contain no track ReplayGain. */
    replayGain?: TrackReplayGain | null;
  };
}

export interface LibraryScanStatus {
  scanning: boolean;
  /** "discovering": listing folders (total = files found so far); "reading": reading tags. */
  phase?: "discovering" | "reading";
  processed: number;
  total: number;
  currentPath?: string;
}

/** A short message shown to the user as a toast; sent by the main process or raised in the UI. */
export interface AppNotification {
  level: "info" | "success" | "error";
  message: string;
  playlistUndo?: import("../types/undo").PlaylistUndo;
}

/** Tag changes written to an editable media file (write-metadata). */
export interface TagEdits {
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  year?: string;
}

export interface LyricsCandidate {
  id: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  text?: string;
  syncedLyrics?: import("../utils/syncedLyrics").TimedLyric[];
}

export type LyricsCooldown = { status: "cooldown"; reason: "rate-limit" | "busy"; retryAt: number };

export type LyricsFailure =
  | LyricsCooldown
  | {
      status:
        | "unsupported"
        | "unsupported-tag"
        | "changed"
        | "invalid-text"
        | "invalid-lrc"
        | "read-failed"
        | "write-failed"
        | "no-match"
        | "no-plain-lyrics"
        | "timeout"
        | "provider-error";
    };

export type LyricsState =
  | {
      status: "ready";
      revision: string;
      lyrics: string;
      syncedLyrics?: import("../utils/syncedLyrics").TimedLyric[];
      hasSyncedLyrics?: boolean;
      cooldown?: LyricsCooldown;
    }
  | LyricsFailure;

export type LyricsSaveResult = { status: "saved"; track: FileItem; synced?: true } | LyricsFailure;
export type LyricsFetchResult =
  LyricsSaveResult | { status: "review"; candidates: LyricsCandidate[] };
export type LrcImportResult =
  | { status: "preview"; lines: import("../utils/syncedLyrics").TimedLyric[] }
  | { status: "cancelled" }
  | { status: "invalid-lrc" | "read-failed" };

/** A question for the user, shown in the app's own dialog (main process or renderer). */
export interface ConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  /** Button labels, left to right; the answer is the index of the chosen one. */
  buttons: string[];
  /** Button chosen with Enter (and focused). */
  defaultId: number;
  /** Answer when the dialog is dismissed (Esc, clicking outside). */
  cancelId: number;
  /** Button styled as destructive (e.g. "Delete"). */
  dangerId?: number;
}

export interface ConfirmRequest extends ConfirmOptions {
  id: number;
}

export interface Playlist {
  id: string;
  name: string;
  description?: string;
  songs: string[];
  sortBy?: "custom" | "title" | "artist" | "duration";
  sortDescending?: boolean;
  createdAt: string;
  updatedAt: string;
  isFixed?: boolean;
  smart?: SmartState;
  smartOffline?: boolean;
}

export type SaveQueueResult =
  | { status: "saved"; playlist: Playlist }
  | { status: "library-changed"; unavailablePaths: string[] }
  | { status: "invalid" | "write-failed" };

export type PlaylistExportPathMode = "relative" | "absolute";

export interface PlayRecord {
  hash: string;
  timestamp: number;
}

export type ContextMenuAction =
  | { type: "select-song" }
  | { type: "play-next" }
  | { type: "go-to-album" }
  | { type: "go-to-artist"; artist: string }
  | { type: "open-details" }
  | { type: "set-favorite"; favorited: boolean }
  | { type: "add-to-playlist"; playlistId: string };

export type GroupContextMenuAction =
  | { type: "group-play" }
  | { type: "group-play-next" }
  | { type: "group-add-to-playlist"; playlistId: string };

export type BulkSongAction =
  | {
      type:
        | "play-selection"
        | "shuffle-selection"
        | "play-next"
        | "append-queue"
        | "create-playlist"
        | "edit-tags"
        | "remove-queue"
        | "move-queue-next"
        | "move-queue-end"
        | "remove-playlist";
    }
  | { type: "add-playlist"; playlistId: string }
  | { type: "favorites"; favorited: boolean };

declare global {
  interface Window {
    api: {
      /** Folder picker with multi-select; resolves to [] when cancelled. */
      selectDirectories: () => Promise<string[]>;
      /**
       * Adds folders to the library, enforcing that library folders never overlap (may ask the
       * user to confirm replacing inner folders). Resolves to the resulting config.
       */
      addLibraryFolders: (folders: string[]) => Promise<UserConfig>;
      getDirectoryTree: (dirPath: string) => Promise<FileItem[]>;
      showSongContextMenu: (
        song: FileItem,
        allowSelect?: boolean,
      ) => Promise<ContextMenuAction | null>;
      showBulkSongMenu: (options: {
        count: number;
        queue: boolean;
        playlist: boolean;
      }) => Promise<BulkSongAction | null>;
      showGroupContextMenu: (groupName: string) => Promise<GroupContextMenuAction | null>;
      getConfig: () => Promise<UserConfig>;
      updateConfig: (config: Partial<UserConfig>) => Promise<UserConfig>;
      getLibraryFiles: () => Promise<FileItem[]>;
      onLibraryUpdated: (callback: (files: FileItem[]) => void) => () => void;
      scanDuplicateFiles: () => Promise<DuplicateScanResult>;
      cancelDuplicateScan: () => Promise<void>;
      onDuplicateScanProgress: (callback: (progress: DuplicateProgress) => void) => () => void;
      getUnavailablePlaylistEntries: () => Promise<UnavailablePlaylist[]>;
      removeUnavailablePlaylistEntries: (
        id: string,
        expected: string[],
        indices: number[],
      ) => Promise<UnavailableRemovalResult>;
      refreshLibrary: () => Promise<void>;
      fileExists: (filePath: string) => Promise<boolean>;
      /** Notifications raised before the UI was listening (e.g. during startup). */
      takePendingNotifications: () => Promise<AppNotification[]>;
      onNotification: (callback: (notification: AppNotification) => void) => () => void;
      onConfirmRequest: (callback: (request: ConfirmRequest) => void) => () => void;
      respondToConfirm: (id: number, response: number) => void;
      getLibraryScanStatus: () => Promise<LibraryScanStatus>;
      onLibraryScanStatus: (callback: (status: LibraryScanStatus) => void) => () => void;
      getMetadata: (filePath: string) => Promise<FileItem>;
      getPathForFile: (file: File) => string;
      prepareVolumeAnalysis: (file: string) => Promise<VolumeAnalysisRequest>;
      storeVolumeAnalysis: (
        file: string,
        revision: string,
        gain: TrackReplayGain | null,
      ) => Promise<VolumeAnalysisResult | null>;
      getPlaylists: () => Promise<Playlist[]>;
      getPlaylist: (id: string) => Promise<Playlist | null>;
      createPlaylist: (name: string) => Promise<Playlist | null>;
      getSmartPlaylistChoices: () => Promise<SmartChoices>;
      previewSmartPlaylist: (definition: SmartDefinition) => Promise<SmartPreview | null>;
      saveSmartPlaylist: (
        name: string,
        definition: SmartDefinition,
        id?: string,
      ) => Promise<Playlist | null>;
      refreshSmartPlaylist: (id: string) => Promise<Playlist | null>;
      copySmartPlaylist: (id: string, name: string) => Promise<Playlist | null>;
      onSmartPlaylistHistoryChanged: (callback: () => void) => () => void;
      saveQueueAsPlaylist: (name: string, paths: string[]) => Promise<SaveQueueResult>;
      importPlaylist: () => Promise<Playlist | null>;
      exportPlaylist: (
        name: string,
        paths: string[],
        mode: PlaylistExportPathMode,
      ) => Promise<boolean>;
      removePlaylistEntries: (
        id: string,
        expectedPaths: string[],
        indices: number[],
      ) => Promise<boolean>;
      updatePlaylist: (
        id: string,
        data: Partial<
          Pick<Playlist, "name" | "songs" | "description" | "sortBy" | "sortDescending">
        >,
      ) => Promise<Playlist>;
      deletePlaylist: (id: string) => Promise<void>;
      /** Asks the user about duplicates; resolves to the updated playlist, or null if cancelled. */
      addSongsToPlaylist: (id: string, paths: string[]) => Promise<Playlist | null>;
      /** Asks for confirmation; resolves to the (possibly unchanged) playlist. */
      removePlaylistDuplicates: (id: string) => Promise<Playlist | null>;
      undoPlaylistRemoval: (
        id: string,
        token: string,
      ) => Promise<import("../types/undo").PlaylistUndoResult>;
      onPlaylistsChanged: (callback: () => void) => () => void;
      getFavorites: () => Promise<string[]>;
      setFavorite: (filePath: string, favorited: boolean) => Promise<boolean>;
      setFavorites: (paths: string[], favorited: boolean) => Promise<boolean>;
      onFavoritesChanged: (callback: (ids: string[]) => void) => () => void;
      writeMetadata: (filePath: string, tags: TagEdits) => Promise<boolean>;
      getBulkTagTracks: (paths: string[]) => Promise<import("../types/bulkTags").BulkTagTrack[]>;
      saveBulkTags: (
        targets: import("../types/bulkTags").BulkTagTarget[],
        edits: import("../types/bulkTags").BulkTagEdits,
      ) => Promise<import("../types/bulkTags").BulkTagResult[] | null>;
      getLyricsState: (filePath: string) => Promise<LyricsState>;
      fetchLyrics: (filePath: string, revision: string) => Promise<LyricsFetchResult>;
      saveLyrics: (filePath: string, revision: string, text: string) => Promise<LyricsSaveResult>;
      importLrc: () => Promise<LrcImportResult>;
      saveSyncedLyrics: (
        filePath: string,
        revision: string,
        lines: import("../utils/syncedLyrics").TimedLyric[],
        plain?: string,
      ) => Promise<LyricsSaveResult>;
      getArtistInfo: (name: string) => Promise<ArtistInfo | null>;
      /** Custom pictures of all artists that have one, by artist name. */
      getArtistPictures: () => Promise<Record<string, string>>;
      updateArtistInfo: (name: string, data: Partial<ArtistInfo>) => Promise<ArtistInfo>;
      selectArtistImage: () => Promise<string | null>;
      setArtistPicture: (name: string, picture: string | null) => Promise<ArtistInfo | null>;
      getAlbumCovers: () => Promise<Record<string, string>>;
      onArtworkChanged: (callback: () => void) => () => void;
      getCoverArtTargets: (scope: CoverArtScope) => Promise<CoverArtTargets>;
      pickCoverArtImage: () => Promise<CoverArtImage | null>;
      saveCoverArt: (
        scope: CoverArtScope,
        token: string,
        targets: CoverArtSelection[],
      ) => Promise<CoverArtResult | null>;
      resetAlbumCover: (name: string) => Promise<boolean>;
      showFileInFolder: (filePath: string) => Promise<void>;
      openExternalUrl: (url: string) => Promise<void>;
      getSession: () => Promise<SessionData | null>;
      saveSession: (data: SessionData) => Promise<void>;
      clearSession: () => Promise<void>;
      savePlaybackPosition: (position: number) => void;
      recordPlay: (hash: string, timestamp?: number) => Promise<void>;
      getPlayCounts: () => Promise<Record<string, number>>;
      getRecentPlays: (limit?: number) => Promise<PlayRecord[]>;
      minimizeWindow: () => Promise<void>;
      maximizeWindow: () => Promise<void>;
      closeWindow: () => Promise<void>;
      isMaximized: () => Promise<boolean>;
      onMaximizedChanged: (callback: (isMaximized: boolean) => void) => () => void;
      enterMiniMode: () => Promise<void>;
      exitMiniMode: () => Promise<void>;
      getWindowBounds: () => Promise<{ x: number; y: number; width: number; height: number }>;
      setWindowPosition: (x: number, y: number, width: number, height: number) => void;
    };
  }
}

declare module "*.module.css" {
  const classes: { [key: string]: string };
  export default classes;
}
