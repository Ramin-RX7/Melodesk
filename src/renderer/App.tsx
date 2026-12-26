import { VideoContext, VideoArtwork } from "./components/VideoArtwork";
import React, { useEffect, useRef, useState } from "react";

import { HomeDetailKey, HomeView } from "./components/HomeView/HomeView";
import type { HomePreferences } from "../types/homeLayout";
import { usePinnedPlaylists } from "../hooks/usePinnedPlaylists";
import { PlaylistView } from "./components/PlaylistView";
import { PlaylistNameDialog } from "./components/PlaylistNameDialog";
import { CoverArtDialog } from "./components/CoverArtDialog";
import { BulkTagDialog } from "./components/BulkTagDialog";
import type { SongSelection } from "../hooks/useSongSelection";
import { SettingsView } from "./components/SettingsView";
import { SongDetailsView } from "./components/SongDetailsView";
import { PlaybackBar, PLAYBACK_BAR_HEIGHT, PLAYBACK_FADE_MS } from "./components/PlaybackBar";
import { TitleBar } from "./components/TitleBar/TitleBar";
import { MiniPlayer } from "./components/MiniPlayer/MiniPlayer";
import { QueueView } from "./components/Queue/QueueView";
import { BulkSongAction, CoverArtScope, FileItem, SessionData, UserConfig } from "./types";
import { GlobalSearchNavTarget } from "./components/GlobalSearch/GlobalSearch";
import { normalizeGenre } from "../utils/metadata";
import { replayGainFactor } from "../utils/replayGain";
import { useAudioPlayer } from "../hooks/useAudioPlayer";
import { useEqualizer } from "../hooks/useEqualizer";
import { useLibrary } from "../hooks/useLibrary";
import { useKeyboardControls } from "../hooks/useKeyboardControls";
import { LibraryView } from "./components/LibraryView";
import { LibraryHealthView, initialHealthView } from "./components/LibraryHealth/LibraryHealthView";
import { useDuplicateScan } from "../hooks/useDuplicateScan";
import { usePlaylistHealth } from "../hooks/usePlaylistHealth";
import { Navbar } from "./components/Navbar/Navbar";
import { GroupedView } from "./components/GroupedView/GroupedView";
import { DEFAULT_ARTIST_DETAIL, type ArtistDetailOptions } from "./components/GroupedView/types";
import { useQueue } from "../hooks/useQueue";
import { usePlaybackController } from "../hooks/usePlaybackController";
import { usePlayTracker } from "../hooks/usePlayTracker";
import { useLibraryScanStatus } from "../hooks/useLibraryScanStatus";
import { useToasts } from "../hooks/useToasts";
import { usePlaybackPositionSaver } from "../hooks/usePlaybackPosition";
import { Toasts } from "./components/Toasts/Toasts";
import { useConfirm } from "../hooks/useConfirm";
import { useFavorites } from "../hooks/useFavorites";
import { ConfirmDialog } from "./components/ConfirmDialog/ConfirmDialog";
import { colors, buildRootCss, DEFAULT_PALETTE, DEFAULT_THEME_COLOR } from "./theme/colors";
import { applyPalette } from "./theme/applyTheme";
import { getTheme, DEFAULT_THEME_ID } from "./theme/themes";

type Page =
  | "home"
  | "library"
  | "library-health"
  | "artists"
  | "genres"
  | "albums"
  | "playlists"
  | "details"
  | "queue"
  | "settings";
type GroupSortBy = "alphabet" | "count";

type NavSnapshot = {
  view: Page;
  activeTab: Exclude<Page, "details" | "queue" | "settings" | "library-health">;
  selectedGroup: { type: "artist" | "album" | "genre"; name: string } | null;
  searchQuery: string;
  sortBy: GroupSortBy;
  sortDescending: boolean;
  artistDetail?: ArtistDetailOptions;
  selectedLibraryPath: string | null;
  openPlaylistId: string | null;
  playlistsSearch: string;
  homeDetail: HomeDetailKey | null;
  healthView: typeof initialHealthView;
  scrollTop: number;
};

export default function App() {
  const [activeTab, setActiveTab] = useState<NavSnapshot["activeTab"]>("home");
  const [view, setView] = useState<Page>("home");
  const [config, setConfig] = useState<UserConfig | null>(null);
  const savedPlaylistsForPins = usePinnedPlaylists(!!config?.pinnedPlaylistIds.length);
  const homeWrite = useRef({ layout: 0, pins: 0 });
  const [tree, setTree] = useState<FileItem[]>([]);
  const [allTracks, setAllTracks] = useState<FileItem[]>([]);
  const [healthView, setHealthView] = useState(initialHealthView);
  const [selectedLibraryPath, setSelectedLibraryPath] = useState<string | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<{
    type: "artist" | "album" | "genre";
    name: string;
  } | null>(null);
  const [currentTrack, setCurrentTrack] = useState<FileItem | null>(null);
  // The song shown on the details page. Independent of playback: opening a song's details
  // never changes what is playing.
  const [detailsTrack, setDetailsTrack] = useState<FileItem | null>(null);
  const [coverScope, setCoverScope] = useState<CoverArtScope>();
  const [bulkTagTracks, setBulkTagTracks] = useState<FileItem[]>();
  const [openLyricsOnDetails, setOpenLyricsOnDetails] = useState(false);
  const [isMini, setIsMini] = useState(false);
  const { toasts, showToast, dismissToast } = useToasts();
  const duplicateScan = useDuplicateScan();
  const playlistHealth = usePlaylistHealth(view === "library-health", allTracks, showToast);
  const { favoriteIds, setFavorite } = useFavorites(showToast);
  const currentLibrarySong =
    currentTrack && allTracks.find((track) => track.path === currentTrack.path);
  const favoriteId = currentLibrarySong?.hash;
  const isFavorite = !!(favoriteId && favoriteIds?.includes(favoriteId));
  const { question, answer: answerQuestion, confirm } = useConfirm();
  // Song whose position the saved session holds (see the session-save effect).
  const sessionTrackPathRef = useRef<string | null>(null);

  const enterMini = () => {
    setIsMini(true);
    window.api.enterMiniMode();
  };
  const exitMini = () => {
    setIsMini(false);
    window.api.exitMiniMode();
  };

  // A song's tags were edited on the details page: show the new data everywhere it appears.
  const updateTracks = (tracks: FileItem[]) => {
    const updated = new Map(tracks.map((track) => [track.path, track]));
    const replace = (track: FileItem) => updated.get(track.path) ?? track;
    setDetailsTrack((prev) => (prev ? replace(prev) : prev));
    setCurrentTrack((prev) => (prev ? replace(prev) : prev));
    setAllTracks((prev) => prev.map(replace));
    refreshQueueTracks(replace);
  };
  const handleTrackUpdated = (track: FileItem) => updateTracks([track]);

  // Single source of truth for theme color fallback
  const themeColor = config?.themeColor || DEFAULT_THEME_COLOR;

  // Search and Sort states
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<GroupSortBy>("alphabet");
  const [sortDescending, setSortDescending] = useState(false);
  const [artistDetail, setArtistDetail] = useState(DEFAULT_ARTIST_DETAIL);

  // Navigation history
  const [navHistory, setNavHistory] = useState<NavSnapshot[]>([]);

  // Controlled open playlist (replaces playlistToOpen)
  const [openPlaylistId, setOpenPlaylistId] = useState<string | null>(null);
  const [playlistsGlobalSearch, setPlaylistsGlobalSearch] = useState("");
  const [queuePlaylistDraft, setQueuePlaylistDraft] = useState<{
    paths: string[];
    unavailablePaths: ReadonlySet<string>;
    selection?: SongSelection;
  }>();
  // Home's "Show all" page, if one is open (part of navigation history like any page).
  const [homeDetail, setHomeDetail] = useState<HomeDetailKey | null>(null);

  // Scroll container tracking for history restore
  const scrollContainerRef = useRef<HTMLElement | null>(null);
  const pendingScrollRestoreRef = useRef<number>(0);
  // Forward ref so useKeyboardControls can reference handleGoBack before it's declared
  const handleGoBackRef = useRef<() => void>(() => {});
  // Ref to the global search input so a keyboard shortcut can focus it
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Audio Player
  const audioPlayerState = useAudioPlayer(config, setConfig);
  const {
    audioRef,
    primaryAudioRef,
    bindAudio,
    transport,

    isPlaying,
    duration,

    setDuration,

    handleSeek,
    seekForward,
    seekBackward,

    previewVolume,
    commitVolume,
  } = audioPlayerState;

  // Insert the Web Audio equalizer between the <audio> element and the speakers.
  useEqualizer(primaryAudioRef, config);

  // Queue and Playback States
  const queueState = useQueue(currentTrack, allTracks);
  const {
    queue,
    setQueue,
    currentIndex,
    setCurrentIndex,
    repeatMode,
    setRepeatMode,
    isShuffle,
    setIsShuffle,
    shuffledQueue,
    setShuffledQueue,

    activeQueue,
    customOrder,
    setCustomOrder,
    isCustomOrder,
    resetCustomOrder,
    moveInQueue,
    appendToQueue,
    moveQueueEntries,
    refreshQueueTracks,
    handleShuffleToggle,
    handleRepeatToggle,
  } = queueState;

  // Use library
  useLibrary(setAllTracks, setTree, selectedLibraryPath);
  const scanStatus = useLibraryScanStatus();

  // Utilities that use both Playback and Queue
  const {
    analyzingVolume,
    togglePlay,
    togglePlayFromSpace,
    playTrack,
    handleShufflePlay,
    handleNext,
    handlePrevious,
    handleDrop,
    playNext,
    playNextAndPlay,
    playNextMultiple,
    handleRemoveFromQueue,
    handleRemoveQueueEntries,
    handleClearQueue,
    relocateCurrent,
  } = usePlaybackController({
    config,
    queueState,
    audioState: audioPlayerState,
    currentTrack,
    setCurrentTrack,
    notify: showToast,
  });

  // A library folder that was removed (e.g. in Settings) can't stay open on the Library page,
  // including when Back would return to it.
  const libraryPaths = config?.libraryPaths;
  useEffect(() => {
    if (selectedLibraryPath && libraryPaths && !libraryPaths.includes(selectedLibraryPath)) {
      setSelectedLibraryPath(null);
    }
  }, [libraryPaths, selectedLibraryPath]);

  // After a library update, swap the queue's song objects for the fresh ones (same path, or same
  // song id for a file that was moved or renamed) so the queue, playback bar and details page
  // show current tags and paths. Songs no longer in the library stay as they are.
  useEffect(() => {
    if (allTracks.length === 0) return;
    const byPath = new Map(allTracks.map((t) => [t.path, t]));
    const byId = new Map(allTracks.filter((t) => t.hash).map((t) => [t.hash!, t]));
    const refresh = (t: FileItem): FileItem =>
      byPath.get(t.path) ?? (t.hash ? byId.get(t.hash) : undefined) ?? t;
    if (currentTrack) {
      const fresh = refresh(currentTrack);
      if (fresh.path !== currentTrack.path)
        relocateCurrent(
          currentTrack.path,
          fresh.path,
          fresh.metadata?.replayGain ? replayGainFactor(fresh.metadata.replayGain) : undefined,
        );
    }
    refreshQueueTracks(refresh);
    setCurrentTrack((prev) => (prev ? refresh(prev) : prev));
    setDetailsTrack((prev) => (prev ? refresh(prev) : prev));
    // Only when the library changes; the playing song is read as of that moment.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allTracks]);

  usePlaybackPositionSaver(audioRef, config?.restoreSession ?? false, transport);

  // Record plays once enough of a song has actually been listened to
  usePlayTracker(audioRef, currentTrack, config?.playCountThresholdPercent ?? 50, transport);

  useEffect(() => {
    // Add global styles to remove margins
    const style = document.createElement("style");
    style.innerHTML = `
      :root {
        ${buildRootCss(DEFAULT_PALETTE, DEFAULT_THEME_COLOR)}
      }
      body, html {
        margin: 0;
        padding: 0;
        overflow: hidden;
        height: 100%;
        background-color: var(--bgBase);
      }
      * {
        box-sizing: border-box;
      }
      ::-webkit-scrollbar {
        width: 8px;
        height: 8px;
      }
      ::-webkit-scrollbar-track {
        background: var(--bgElevated);
      }
      ::-webkit-scrollbar-thumb {
        background: var(--borderSubtle);
        border-radius: 4px;
      }
      ::-webkit-scrollbar-thumb:hover {
        background: var(--border);
      }
    `;
    document.head.appendChild(style);

    const init = async () => {
      try {
        const userConfig = await window.api.getConfig();
        setConfig(userConfig);

        // Load initial library tracks from cache immediately
        const tracks = await window.api.getLibraryFiles();
        setAllTracks(tracks);

        // Nothing to show on Home yet: start on Library, where folders are added (and the
        // first scan's progress is visible in the navbar).
        if (tracks.length === 0) {
          setActiveTab("library");
          setView("library");
        }

        if (userConfig.restoreSession) {
          const session = await window.api.getSession();
          if (session && session.queue && session.queue.length > 0) {
            const trackMap = new Map(tracks.map((t) => [t.path, t]));
            const restoredQueue = session.queue
              .map((p) => trackMap.get(p))
              .filter(Boolean) as FileItem[];
            const restoredShuffled = session.shuffledQueue
              .map((p) => trackMap.get(p))
              .filter(Boolean) as FileItem[];
            // Songs from the last session that are no longer in the library (moved or deleted)
            // are left out. Skipped while the library is still empty (first scan running).
            const missing = session.queue.length - restoredQueue.length;
            if (missing > 0 && tracks.length > 0) {
              showToast({
                level: "info",
                message:
                  restoredQueue.length === 0
                    ? "Your last session couldn't be restored: its songs are no longer in your library."
                    : `${missing} song${missing === 1 ? "" : "s"} from your last session ${missing === 1 ? "is" : "are"} no longer in your library and ${missing === 1 ? "was" : "were"} removed from the queue.`,
              });
            }
            if (restoredQueue.length > 0) {
              setQueue(restoredQueue);
              setShuffledQueue(restoredShuffled.length > 0 ? restoredShuffled : restoredQueue);
              setIsShuffle(session.isShuffle);
              setRepeatMode(session.repeatMode);
              if (session.customOrder === "normal" || session.customOrder === "shuffle") {
                setCustomOrder(session.customOrder);
              }
              const activeLen = session.isShuffle ? restoredShuffled.length : restoredQueue.length;
              const clampedIndex = Math.max(0, Math.min(session.currentIndex, activeLen - 1));
              const activeList = session.isShuffle ? restoredShuffled : restoredQueue;
              const trackToRestore =
                (session.currentTrackPath ? trackMap.get(session.currentTrackPath) : null) ??
                activeList[clampedIndex];
              // Locate the track in the restored list: removed songs shift the saved index.
              const restoredIndex = trackToRestore
                ? activeList.findIndex((t) => t.path === trackToRestore.path)
                : -1;
              setCurrentIndex(restoredIndex >= 0 ? restoredIndex : clampedIndex);
              if (trackToRestore) {
                setCurrentTrack(trackToRestore);
                if (trackToRestore.metadata?.duration)
                  setDuration(trackToRestore.metadata.duration);
                const audio = audioRef.current;
                if (audio) {
                  transport.load(
                    trackToRestore.path,
                    replayGainFactor(trackToRestore.metadata?.replayGain),
                  );
                  // Continue where the user left off (only if it's the song that was playing).
                  const position = session.position ?? 0;
                  if (trackToRestore.path === session.currentTrackPath && position > 0) {
                    sessionTrackPathRef.current = trackToRestore.path;
                    audio.addEventListener(
                      "loadedmetadata",
                      () => {
                        if (position < audio.duration) audio.currentTime = position;
                      },
                      { once: true },
                    );
                  }
                }
              }
            }
          }
        }
      } catch (error) {
        console.error("Failed to load config or initial library:", error);
      }
    };
    init();

    return () => {
      document.head.removeChild(style);
    };
    // Startup runs once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Apply the selected theme + per-role overrides to :root whenever they change.
  const appearance = config?.appearance;
  const configLoaded = config !== null;
  useEffect(() => {
    if (!configLoaded) return;
    const base = getTheme(appearance?.themeId ?? DEFAULT_THEME_ID)?.palette ?? DEFAULT_PALETTE;
    applyPalette({ ...base, ...(appearance?.colors ?? {}) }, themeColor);
  }, [configLoaded, appearance, themeColor]);

  const restoreSession = config?.restoreSession;
  useEffect(() => {
    if (restoreSession === undefined) return;

    if (!restoreSession) {
      window.api.clearSession();
      return;
    }

    if (!currentTrack) return;

    const data: SessionData = {
      currentTrackPath: currentTrack.path,
      queue: queue.map((t) => t.path),
      shuffledQueue: shuffledQueue.map((t) => t.path),
      currentIndex,
      isShuffle,
      repeatMode,
      customOrder,
    };
    // A different song starts from the beginning; the same song keeps its saved position
    // (usePlaybackPositionSaver keeps it up to date).
    if (sessionTrackPathRef.current !== currentTrack.path) {
      sessionTrackPathRef.current = currentTrack.path;
      data.position = 0;
    }
    window.api.saveSession(data);
  }, [
    currentTrack,
    queue,
    shuffledQueue,
    currentIndex,
    isShuffle,
    repeatMode,
    customOrder,
    restoreSession,
  ]);

  const handleScrollRef = (el: HTMLElement | null) => {
    scrollContainerRef.current = el;
    if (el && pendingScrollRestoreRef.current > 0) {
      const pos = pendingScrollRestoreRef.current;
      pendingScrollRestoreRef.current = 0;
      requestAnimationFrame(() => {
        el.scrollTop = pos;
      });
    }
  };

  const pushNav = () => {
    const snap: NavSnapshot = {
      view,
      activeTab,
      selectedGroup,
      searchQuery,
      sortBy,
      sortDescending,
      artistDetail:
        (view === "artists" || view === "albums") && selectedGroup ? artistDetail : undefined,
      selectedLibraryPath,
      openPlaylistId,
      playlistsSearch: playlistsGlobalSearch,
      homeDetail,
      healthView,
      scrollTop: scrollContainerRef.current?.scrollTop ?? 0,
    };
    // Keep at most `limit` entries (careful: slice(-0) would keep everything).
    const limit = Math.max(1, config?.navigationHistorySize ?? 20);
    setNavHistory((prev) => [...prev.slice(Math.max(0, prev.length - (limit - 1))), snap]);
  };

  const handleGoBack = () => {
    setNavHistory((prev) => {
      if (prev.length === 0) {
        // No history: step out of the current sub-page instead.
        if (view === "details" || view === "library-health") {
          setView(activeTab);
        } else if (selectedGroup) {
          setSelectedGroup(null);
          setSearchQuery("");
        } else if (openPlaylistId) {
          setOpenPlaylistId(null);
        } else if (view === "library" && selectedLibraryPath) {
          setSelectedLibraryPath(null);
        } else if (view === "home" && homeDetail) {
          setHomeDetail(null);
        }
        return prev;
      }
      const snap = prev[prev.length - 1];
      setView(snap.view as Page);
      setActiveTab(snap.activeTab);
      setSelectedGroup(snap.selectedGroup);
      setSearchQuery(snap.searchQuery);
      setSortBy(snap.sortBy);
      setSortDescending(snap.sortDescending);
      if (snap.artistDetail) setArtistDetail(snap.artistDetail);
      setSelectedLibraryPath(snap.selectedLibraryPath);
      setOpenPlaylistId(snap.openPlaylistId);
      setPlaylistsGlobalSearch(snap.playlistsSearch);
      setHomeDetail(snap.homeDetail);
      setHealthView(snap.healthView);
      pendingScrollRestoreRef.current = snap.scrollTop;
      return prev.slice(0, -1);
    });
  };

  handleGoBackRef.current = handleGoBack;

  const toggleQueue = () => {
    if (view === "queue") {
      handleGoBack();
    } else {
      pushNav();
      setView("queue");
    }
  };

  const handleGroupSelect = (group: { type: "artist" | "album" | "genre"; name: string }) => {
    pushNav();
    setSelectedGroup(group);
    setSearchQuery("");
  };

  const handlePlaylistSelect = (id: string) => {
    pushNav();
    setOpenPlaylistId(id);
  };

  const handlePlaylistClose = () => handleGoBack();

  const saveHomePreferences = async (changes: Partial<HomePreferences>) => {
    if (!config) return;
    const layoutWrite = changes.homeSections && ++homeWrite.current.layout;
    const pinWrite = changes.pinnedPlaylistIds && ++homeWrite.current.pins;
    setConfig((current) => current && { ...current, ...changes });
    try {
      await window.api.updateConfig(changes);
    } catch (error) {
      console.error("Couldn’t save Home preferences:", error);
      const saved = await window.api.getConfig().catch(() => config);
      const restoreLayout = layoutWrite === homeWrite.current.layout;
      const restorePins = pinWrite === homeWrite.current.pins;
      if (restoreLayout || restorePins) {
        setConfig(
          (current) =>
            current && {
              ...current,
              ...(restoreLayout && { homeSections: saved.homeSections }),
              ...(restorePins && { pinnedPlaylistIds: saved.pinnedPlaylistIds }),
            },
        );
        showToast({ level: "error", message: "Couldn’t save Home preferences. Try again." });
      }
    }
  };

  const togglePlaylistPin = (id: string) => {
    if (!config) return;
    const pins = config.pinnedPlaylistIds;
    void saveHomePreferences({
      pinnedPlaylistIds: pins.includes(id) ? pins.filter((pin) => pin !== id) : [...pins, id],
    });
  };

  const openQueuePlaylistDialog = () => {
    if (activeQueue.length) {
      setQueuePlaylistDraft({
        paths: activeQueue.map((track) => track.path),
        unavailablePaths: new Set(),
      });
    }
  };

  const libraryTrackPaths = queuePlaylistDraft
    ? new Set(
        allTracks.filter((track) => track.isMedia && !track.isDirectory).map((track) => track.path),
      )
    : undefined;
  const playlistPaths =
    queuePlaylistDraft?.paths.filter(
      (path) => libraryTrackPaths?.has(path) && !queuePlaylistDraft.unavailablePaths.has(path),
    ) ?? [];
  const skippedCount = (queuePlaylistDraft?.paths.length ?? 0) - playlistPaths.length;
  const saveQueuePlaylist = async (name: string) => {
    const result = await window.api.saveQueueAsPlaylist(name, playlistPaths);
    if (result.status === "library-changed") {
      setQueuePlaylistDraft(
        (draft) =>
          draft && {
            ...draft,
            unavailablePaths: new Set([...draft.unavailablePaths, ...result.unavailablePaths]),
          },
      );
      return "The library changed. Review the updated track count before saving.";
    }
    if (result.status !== "saved") return "The playlist couldn't be saved. Try again.";
    queuePlaylistDraft?.selection?.clear();
    setQueuePlaylistDraft(undefined);
    showToast({ level: "success", message: `Saved "${result.playlist.name}" to Playlists.` });
  };

  const handleGlobalSearchNavigate = (target: GlobalSearchNavTarget) => {
    pushNav();
    const tabName = target.tab as NavSnapshot["activeTab"];
    setActiveTab(tabName);
    setView(tabName);
    setSelectedGroup(null);

    if (target.tab === "playlists") {
      if (target.playlistId) setOpenPlaylistId(target.playlistId);
      if (target.query !== undefined) setPlaylistsGlobalSearch(target.query);
    } else {
      if (target.query !== undefined) setSearchQuery(target.query);
      if (target.groupName) {
        const type = target.tab === "albums" ? "album" : "artist";
        setSelectedGroup({ type: type as "album" | "artist", name: target.groupName });
        setSearchQuery("");
      }
    }
  };

  const showGroupContextMenu = async (e: React.MouseEvent, _name: string, songs: FileItem[]) => {
    e.preventDefault();
    if (songs.length === 0) return;
    const action = await window.api.showGroupContextMenu(_name);
    if (!action) return;

    if (action.type === "group-play") {
      playTrack(songs[0], songs);
    } else if (action.type === "group-play-next") {
      playNextMultiple(songs);
    } else if (action.type === "group-add-to-playlist") {
      await window.api.addSongsToPlaylist(
        action.playlistId,
        songs.map((s) => s.path),
      );
    }
  };

  const applyBulkAction = async (action: BulkSongAction, selection: SongSelection) => {
    if (!selection.isCurrent()) return;
    const tracks = selection.rows.map(({ track }) => track);
    const indexed = selection.rows.map(({ index }) => index);
    const paths = tracks.map(({ path }) => path);
    const inLibrary = new Set(allTracks.map(({ path }) => path));
    const libraryPaths = paths.filter((path) => inLibrary.has(path));
    const notifySkipped = () => {
      const skipped = paths.length - libraryPaths.length;
      if (skipped)
        showToast({ level: "info", message: `Skipped ${skipped} selected outside the library.` });
    };
    let success = true;
    switch (action.type) {
      case "play-selection":
        resetCustomOrder();
        setIsShuffle(false);
        setQueue(tracks);
        playTrack(tracks[0], undefined, 0);
        break;
      case "shuffle-selection":
        handleShufflePlay(tracks);
        break;
      case "play-next":
        playNextMultiple(tracks);
        break;
      case "append-queue":
        appendToQueue(tracks);
        break;
      case "create-playlist":
        setQueuePlaylistDraft({ paths, unavailablePaths: new Set(), selection });
        return;
      case "edit-tags":
        setBulkTagTracks([...new Map(tracks.map((track) => [track.path, track])).values()]);
        return;
      case "add-playlist":
        notifySkipped();
        if (!libraryPaths.length) return;
        success = !!(await window.api.addSongsToPlaylist(action.playlistId, libraryPaths));
        if (!success) return;
        break;
      case "favorites":
        notifySkipped();
        if (!libraryPaths.length) return;
        success = await window.api.setFavorites(libraryPaths, action.favorited);
        break;
      case "remove-playlist":
        if (
          selection.playlist &&
          (await window.api.removePlaylistEntries(
            selection.playlist.id,
            selection.playlist.paths,
            indexed,
          ))
        )
          selection.clear();
        return;
      case "move-queue-next":
      case "move-queue-end":
        if (selection.queue) moveQueueEntries(indexed, action.type === "move-queue-end");
        break;
      case "remove-queue": {
        if (!selection.queue) return;
        handleRemoveQueueEntries(indexed);
        break;
      }
    }
    if (success) selection.clear();
    else
      showToast({
        level: "error",
        message: "Couldn’t apply the action. Check the selection and try again.",
      });
  };
  const bulkAction = useRef(applyBulkAction);
  bulkAction.current = applyBulkAction;

  const showContextMenu = async (
    e: React.MouseEvent,
    song: FileItem,
    selection?: SongSelection,
  ) => {
    e.preventDefault();
    if (selection?.rows.length) {
      try {
        const action = await window.api.showBulkSongMenu({
          count: selection.rows.length,
          queue: !!selection.queue,
          playlist: !!selection.playlist,
        });
        if (action) await bulkAction.current(action, selection);
      } catch {
        showToast({ level: "error", message: "Couldn’t apply the action. Try again." });
      }
      return;
    }
    const allowSelect = !!selection && (config?.showSongSelectMenu ?? true);
    const action = allowSelect
      ? await window.api.showSongContextMenu(song, true)
      : await window.api.showSongContextMenu(song);
    if (!action) return;

    if (action.type === "select-song") {
      if (allowSelect) selection?.enter();
    } else if (action.type === "play-next") {
      playNext(song);
    } else if (action.type === "go-to-album") {
      const album = song.metadata?.album;
      if (!album) return; // the menu item is disabled for songs without an album
      pushNav();
      setActiveTab("albums");
      setView("albums");
      setSearchQuery("");
      setSelectedGroup({ type: "album", name: album });
    } else if (action.type === "go-to-artist") {
      pushNav();
      setActiveTab("artists");
      setView("artists");
      setSearchQuery("");
      setSelectedGroup({ type: "artist", name: action.artist });
    } else if (action.type === "open-details") {
      pushNav();
      setDetailsTrack(song);
      setView("details");
    } else if (action.type === "add-to-playlist") {
      await window.api.addSongsToPlaylist(action.playlistId, [song.path]);
    } else if (action.type === "set-favorite") {
      await setFavorite(song.path, action.favorited);
    }
  };

  const handleTabChange = (tab: NavSnapshot["activeTab"]) => {
    pushNav();
    setActiveTab(tab);
    setView(tab);
    setSelectedGroup(null);
    setSearchQuery("");
    setHomeDetail(null);
    if (tab !== "library") {
      setSelectedLibraryPath(null);
    }
  };

  const handleFileSelect = (item: FileItem, contextQueue?: FileItem[]) => {
    if (item.isMedia) {
      if (currentTrack?.path === item.path) {
        togglePlay();
      } else {
        playTrack(item, contextQueue);
      }
    }
  };

  const videoPath = currentTrack?.metadata?.hasVideo ? currentTrack.path : undefined;
  const fullscreen = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [barVisible, setBarVisible] = useState(false);
  const hideBarTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelBarHide = React.useCallback(() => {
    clearTimeout(hideBarTimer.current);
    hideBarTimer.current = undefined;
  }, []);
  const revealBar = () => {
    cancelBarHide();
    setBarVisible(true);
  };
  const hideBarSoon = () => {
    if (hideBarTimer.current !== undefined) return;
    hideBarTimer.current = setTimeout(() => {
      hideBarTimer.current = undefined;
      setBarVisible(false);
    }, 2000 - PLAYBACK_FADE_MS);
  };
  useEffect(() => {
    if (!expanded) setBarVisible(false);
    return cancelBarHide;
  }, [expanded, cancelBarHide]);
  useEffect(() => {
    const changed = () => setExpanded(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    if (
      !videoPath &&
      document.fullscreenElement &&
      document.fullscreenElement === fullscreen.current
    )
      void document.exitFullscreen();
    if (!videoPath) return;
    const check = () => {
      const element = audioRef.current;
      if (element instanceof HTMLVideoElement && !element.videoWidth && element.readyState >= 2) {
        showToast({
          level: "info",
          message: "Video unavailable. Playing the soundtrack with cover art.",
        });
        if (document.fullscreenElement === fullscreen.current && document.fullscreenElement)
          void document.exitFullscreen();
      }
    };
    transport.events.addEventListener("playing", check);
    if (transport.path === videoPath.replace(/\\/g, "/") && !transport.paused) check();
    return () => transport.events.removeEventListener("playing", check);
  }, [videoPath, transport, audioRef, showToast]);
  const closeVideo = React.useCallback(() => {
    if (document.fullscreenElement && document.fullscreenElement === fullscreen.current)
      void document.exitFullscreen();
  }, []);
  const videoSource = React.useMemo(
    () => ({
      path: videoPath,
      element: audioRef,
      transport,
      expanded,
      expand: () => {
        if (expanded) return closeVideo();
        if (
          !(audioRef.current instanceof HTMLVideoElement) ||
          !audioRef.current.videoWidth ||
          audioRef.current.readyState < 2
        )
          return;
        void fullscreen.current
          ?.requestFullscreen()
          .catch(() => showToast({ level: "error", message: "Could not enter fullscreen." }));
      },
    }),
    [videoPath, audioRef, transport, showToast, expanded, closeVideo],
  );
  // Keyboard Controls
  useKeyboardControls({
    toggleVideoFullscreen: videoPath ? videoSource.expand : undefined,
    togglePlay,
    togglePlayFromSpace,
    handleNext,
    handlePrevious,
    seekForward,
    seekBackward,
    goBack: () => handleGoBackRef.current(),
    focusSearch: () => {
      const input = searchInputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    },
    keybindings: config?.keybindings,
  });

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDrop}
      style={{
        backgroundColor: colors.bgBase,
        color: colors.textPrimary,
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        fontFamily: "Segoe UI, Tahoma, Geneva, Verdana, sans-serif",
        overflow: "hidden",
      }}
    >
      <VideoContext.Provider value={videoSource}>
        {isMini ? (
          <MiniPlayer
            currentTrack={currentTrack || undefined}
            isPlaying={isPlaying}
            analyzingVolume={analyzingVolume}
            onTogglePlay={togglePlay}
            onNext={handleNext}
            onPrevious={handlePrevious}
            onExitMini={exitMini}
            themeColor={themeColor}
          />
        ) : (
          <>
            <TitleBar
              onEnterMini={enterMini}
              themeColor={themeColor}
              scanStatus={scanStatus}
              onScanIndicatorClick={() => handleTabChange("library")}
            />
            {view !== "details" && (
              <Navbar
                activeTab={activeTab}
                themeColor={themeColor}
                onTabChange={handleTabChange}
                onQueueClick={toggleQueue}
                onSettingsClick={() => {
                  pushNav();
                  setView("settings");
                }}
                allTracks={allTracks}
                config={config}
                onPlaySong={(song) => playNextAndPlay(song)}
                onSongContextMenu={showContextMenu}
                onGroupContextMenu={showGroupContextMenu}
                onGlobalSearchNavigate={handleGlobalSearchNavigate}
                canGoBack={navHistory.length > 0}
                onGoBack={handleGoBack}
                searchInputRef={searchInputRef}
              />
            )}

            <main
              style={{
                flex: 1,
                minHeight: 0,
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
                position: "relative",
              }}
            >
              {(() => {
                if (view === "home") {
                  return (
                    <HomeView
                      allTracks={allTracks}
                      currentTrack={currentTrack}
                      themeColor={themeColor}
                      config={config}
                      favoriteIds={favoriteIds}
                      savedPlaylists={savedPlaylistsForPins}
                      onSaveHome={saveHomePreferences}
                      onOpenPlaylist={(playlistId) =>
                        handleGlobalSearchNavigate({ tab: "playlists", playlistId, query: "" })
                      }
                      handleFileSelect={handleFileSelect}
                      handleShufflePlay={handleShufflePlay}
                      onContextMenu={showContextMenu}
                      onScrollRef={handleScrollRef}
                      onSelectArtist={(name) => {
                        pushNav();
                        setActiveTab("artists");
                        setView("artists");
                        setSearchQuery("");
                        setSelectedGroup({ type: "artist", name });
                      }}
                      onNavigateTab={handleTabChange}
                      detail={homeDetail}
                      onOpenDetail={(key) => {
                        pushNav();
                        setHomeDetail(key);
                      }}
                      onCloseDetail={handleGoBack}
                    />
                  );
                }

                if (view === "library") {
                  return (
                    <LibraryView
                      selectedLibraryPath={selectedLibraryPath}
                      tree={tree}
                      config={config}
                      setConfig={setConfig}
                      themeColor={themeColor}
                      setSelectedLibraryPath={setSelectedLibraryPath}
                      onOpenFolder={(path) => {
                        pushNav();
                        setSelectedLibraryPath(path);
                      }}
                      onCloseFolder={handleGoBack}
                      onOpenHealth={() => {
                        pushNav();
                        setView("library-health");
                      }}
                      onScrollRef={handleScrollRef}
                      handleFileSelect={handleFileSelect}
                      onContextMenu={showContextMenu}
                    />
                  );
                }

                if (view === "library-health") {
                  return (
                    <LibraryHealthView
                      tracks={allTracks}
                      minimum={config?.minSongsForAlbum ?? 3}
                      scanning={scanStatus.scanning}
                      options={healthView}
                      duplicates={duplicateScan}
                      playlists={playlistHealth.playlists}
                      playlistError={playlistHealth.error}
                      onOptions={(next) => {
                        if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
                        setHealthView(next);
                      }}
                      onContextMenu={showContextMenu}
                      onDetails={(track) => {
                        pushNav();
                        setDetailsTrack(track);
                        setView("details");
                      }}
                      onArtwork={setCoverScope}
                      onReveal={(file) => void window.api.showFileInFolder(file)}
                      onOpenPlaylist={(id) => {
                        pushNav();
                        setActiveTab("playlists");
                        setView("playlists");
                        setOpenPlaylistId(id);
                      }}
                      onRemoveEntries={playlistHealth.remove}
                      onScrollRef={handleScrollRef}
                    />
                  );
                }

                if (view === "artists" || view === "albums" || view === "genres") {
                  const groupedType =
                    view === "artists" ? "artist" : view === "albums" ? "album" : "genre";

                  return (
                    <GroupedView
                      type={groupedType}
                      allTracks={allTracks}
                      selectedGroup={selectedGroup}
                      searchQuery={searchQuery}
                      sortBy={sortBy}
                      sortDescending={sortDescending}
                      artistDetail={artistDetail}
                      onArtistDetailChange={(options) => {
                        if (options.view !== artistDetail.view && scrollContainerRef.current) {
                          scrollContainerRef.current.scrollTop = 0;
                        }
                        setArtistDetail(options);
                      }}
                      currentTrack={currentTrack}
                      config={config}
                      themeColor={themeColor}
                      onGroupSelect={handleGroupSelect}
                      onGoBack={handleGoBack}
                      onScrollRef={handleScrollRef}
                      setSearchQuery={setSearchQuery}
                      setSortBy={setSortBy}
                      setSortDescending={setSortDescending}
                      normalizeGenre={normalizeGenre}
                      handleFileSelect={handleFileSelect}
                      handleShufflePlay={handleShufflePlay}
                      onContextMenu={showContextMenu}
                      onGroupContextMenu={showGroupContextMenu}
                      onEditAlbumCover={(name) => setCoverScope({ type: "album", name })}
                      notify={showToast}
                    />
                  );
                }

                if (view === "playlists") {
                  return (
                    <PlaylistView
                      allTracks={allTracks}
                      favoriteIds={favoriteIds}
                      themeColor={themeColor}
                      onPlayTrack={playTrack}
                      onShufflePlay={handleShufflePlay}
                      autoUpdateSmartPlaylists={config?.autoUpdateSmartPlaylists ?? true}
                      currentTrack={currentTrack}
                      configDoubleClickToPlay={config?.doubleClickToPlay ?? true}
                      onContextMenu={showContextMenu}
                      selectedPlaylistId={openPlaylistId}
                      onPlaylistSelect={handlePlaylistSelect}
                      onPlaylistClose={handlePlaylistClose}
                      pinnedPlaylistIds={config?.pinnedPlaylistIds}
                      onTogglePin={config ? togglePlaylistPin : undefined}
                      onPlaylistDeleted={(id) => {
                        if (openPlaylistId === id) setOpenPlaylistId(null);
                        homeWrite.current.pins++;
                        setConfig(
                          (current) =>
                            current && {
                              ...current,
                              pinnedPlaylistIds: current.pinnedPlaylistIds.filter(
                                (pin) => pin !== id,
                              ),
                            },
                        );
                      }}
                      onScrollRef={handleScrollRef}
                      initialSearch={playlistsGlobalSearch}
                      confirm={confirm}
                    />
                  );
                }

                if (view === "queue") {
                  return (
                    <QueueView
                      queue={activeQueue}
                      onSaveAsPlaylist={openQueuePlaylistDialog}
                      currentIndex={currentIndex}
                      themeColor={themeColor}
                      onPlayTrack={(track, index) => playTrack(track, undefined, index)}
                      onClearQueue={handleClearQueue}
                      onRemoveFromQueue={handleRemoveFromQueue}
                      onMoveInQueue={moveInQueue}
                      isCustomOrder={isCustomOrder}
                      activeItemRemovable={config?.removeCurrentSongBehavior === "play-next"}
                      onContextMenu={showContextMenu}
                    />
                  );
                }

                if (view === "settings") {
                  return (
                    <SettingsView
                      config={config}
                      setConfig={setConfig}
                      themeColor={themeColor}
                      confirm={confirm}
                    />
                  );
                }

                if (view === "details") {
                  return view === "details" && detailsTrack ? (
                    <SongDetailsView
                      key={detailsTrack.path}
                      currentTrack={detailsTrack}
                      themeColor={themeColor}
                      onBack={handleGoBack}
                      onNavigate={(type, name) => {
                        pushNav();
                        const tabName = `${type}s` as NavSnapshot["activeTab"];
                        setActiveTab(tabName);
                        setView(tabName);
                        setSearchQuery("");
                        setSelectedGroup({ type, name });
                      }}
                      onTrackUpdated={handleTrackUpdated}
                      onEditCoverArt={
                        allTracks.some((track) => track.path === detailsTrack.path)
                          ? () => setCoverScope({ type: "song", path: detailsTrack.path })
                          : undefined
                      }
                      openLyrics={openLyricsOnDetails}
                      onLyricsConsumed={() => setOpenLyricsOnDetails(false)}
                      lyricsPlayback={
                        currentTrack?.path === detailsTrack.path
                          ? { transport, seek: handleSeek }
                          : undefined
                      }
                      notify={showToast}
                    />
                  ) : null;
                }

                return null;
              })()}
            </main>
          </>
        )}

        <video
          ref={bindAudio}
          crossOrigin="anonymous"
          playsInline
          style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
        />
        <div
          ref={fullscreen}
          onMouseMove={
            expanded
              ? (e) => {
                  if (e.clientY >= window.innerHeight - PLAYBACK_BAR_HEIGHT) revealBar();
                  else if (barVisible) hideBarSoon();
                }
              : undefined
          }
          onMouseLeave={expanded ? hideBarSoon : undefined}
          onKeyDown={
            expanded
              ? (e) => {
                  if (e.key === "Tab") revealBar();
                }
              : undefined
          }
          style={{ display: expanded ? "block" : "contents", background: colors.bgBase }}
        >
          {expanded && (
            <div
              style={{
                position: "absolute",
                inset: 0,
                background: colors.bgBase,
              }}
            >
              <VideoArtwork path={videoPath} full />
            </div>
          )}
          {(!isMini || expanded) && (
            <PlaybackBar
              hidden={expanded && !barVisible}
              isPlaying={isPlaying}
              analyzingVolume={analyzingVolume}
              onTogglePlay={togglePlay}
              currentTrack={currentTrack || undefined}
              isFavorite={isFavorite}
              onToggleFavorite={
                favoriteId && favoriteIds && currentTrack
                  ? () => void setFavorite(currentTrack.path, !isFavorite)
                  : undefined
              }
              audioRef={audioRef}
              transport={transport}
              duration={duration}
              onSeek={handleSeek}
              onShowDetails={() => {
                if (!currentTrack) return;
                closeVideo();
                if (view !== "details") pushNav();
                setDetailsTrack(currentTrack);
                setView("details");
              }}
              onShowLyrics={() => {
                if (!currentTrack) return;
                closeVideo();
                if (view !== "details") pushNav();
                setDetailsTrack(currentTrack);
                setOpenLyricsOnDetails(true);
                setView("details");
              }}
              onNext={handleNext}
              onPrevious={handlePrevious}
              isShuffle={isShuffle}
              isCustomOrder={isCustomOrder}
              onToggleShuffle={handleShuffleToggle}
              repeatMode={repeatMode}
              onToggleRepeat={handleRepeatToggle}
              onShowQueue={() => {
                closeVideo();
                toggleQueue();
              }}
              volume={config?.volume ?? 0.5}
              onVolumeChange={previewVolume}
              onVolumeCommit={commitVolume}
              themeColor={themeColor}
              onContextMenu={(event, track) => {
                closeVideo();
                return showContextMenu(event, track);
              }}
            />
          )}
        </div>

        {queuePlaylistDraft && (
          <PlaylistNameDialog
            title={
              queuePlaylistDraft.selection
                ? "Create Playlist from Selection"
                : "Save Queue as Playlist"
            }
            submitLabel="Save Playlist"
            themeColor={themeColor}
            summary={`${playlistPaths.length} ${playlistPaths.length === 1 ? "track" : "tracks"} to save.${skippedCount ? ` ${skippedCount} ${skippedCount === 1 ? "track" : "tracks"} will be skipped because they aren’t in the library.` : ""}`}
            canSave={playlistPaths.length > 0}
            onCancel={() => setQueuePlaylistDraft(undefined)}
            onSave={saveQueuePlaylist}
          />
        )}
        {bulkTagTracks && (
          <BulkTagDialog tracks={bulkTagTracks} onClose={() => setBulkTagTracks(undefined)} />
        )}
        {coverScope && (
          <CoverArtDialog
            scope={coverScope}
            onClose={() => setCoverScope(undefined)}
            onSaved={(tracks) => {
              updateTracks(tracks);
              showToast({
                level: "success",
                message:
                  tracks.length === 1
                    ? "Cover art updated for 1 track."
                    : `Cover art updated for ${tracks.length} tracks.`,
              });
            }}
          />
        )}
        <Toasts toasts={toasts} themeColor={themeColor} onDismiss={dismissToast} mini={isMini} />
        <ConfirmDialog question={question} themeColor={themeColor} onAnswer={answerQuestion} />
      </VideoContext.Provider>
    </div>
  );
}
