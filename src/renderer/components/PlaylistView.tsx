import React, { lazy, Suspense, useState, useEffect, useRef, useCallback, useMemo } from "react";
import { ConfirmOptions, FileItem, Playlist, PlayRecord } from "../types";
import { BUILT_IN_PLAYLIST_NAMES } from "../../types/playlist";
import { formatArtists } from "../../utils/metadata";
import {
  IoArrowBack,
  IoAdd,
  IoTrash,
  IoSearch,
  IoMusicalNote,
  IoSwapVertical,
  IoPencil,
  IoCheckmark,
  IoClose,
  IoTime,
  IoFlame,
  IoHeart,
  IoCopyOutline,
  IoDownloadOutline,
  IoShareOutline,
  IoSparkles,
} from "react-icons/io5";
import { colors } from "../theme/colors";
import { useSongSelection, type SongMenu } from "../../hooks/useSongSelection";
import { VirtualGrid } from "./VirtualGrid";
import { PlaylistNameDialog } from "./PlaylistNameDialog";
const SmartPlaylistEditor = lazy(() => import("./SmartPlaylistEditor"));

const RECENTLY_PLAYED_ID = "__recently_played__";
const MOST_PLAYED_ID = "__most_played__";
const FAVORITES_ID = "__favorites__";
const FIXED_PLAYLIST_LIMIT = 100;
const builtInPlaylists = [
  {
    id: RECENTLY_PLAYED_ID,
    name: BUILT_IN_PLAYLIST_NAMES[RECENTLY_PLAYED_ID],
    description: "Your most recently played songs • updates automatically",
    icon: IoTime,
  },
  {
    id: MOST_PLAYED_ID,
    name: BUILT_IN_PLAYLIST_NAMES[MOST_PLAYED_ID],
    description: "The songs you play the most • updates automatically",
    icon: IoFlame,
  },
  {
    id: FAVORITES_ID,
    name: BUILT_IN_PLAYLIST_NAMES[FAVORITES_ID],
    description: "Songs you’ve added to Favorites",
    icon: IoHeart,
  },
] as const;

const transferButtonStyle: React.CSSProperties = {
  backgroundColor: "transparent",
  color: colors.textPrimary,
  border: `1px solid ${colors.borderSubtle}`,
  borderRadius: "20px",
  padding: "8px 20px",
  fontWeight: "bold",
  display: "flex",
  alignItems: "center",
  gap: "5px",
  whiteSpace: "nowrap",
};

interface PlaylistViewProps {
  allTracks: FileItem[];
  favoriteIds: readonly string[] | undefined;
  themeColor: string;
  onPlayTrack: (track: FileItem, queue: FileItem[]) => void;
  onShufflePlay?: (tracks: FileItem[]) => void;
  autoUpdateSmartPlaylists?: boolean;
  currentTrack: FileItem | null;
  configDoubleClickToPlay: boolean;
  onContextMenu?: SongMenu;
  selectedPlaylistId: string | null;
  onPlaylistSelect: (id: string) => void;
  onPlaylistClose: () => void;
  onPlaylistDeleted?: (id: string) => void;
  onScrollRef?: (el: HTMLElement | null) => void;
  initialSearch?: string;
  /** Asks the user in the app's dialog; resolves to the chosen button's index. */
  confirm: (options: ConfirmOptions) => Promise<number>;
}

export function PlaylistView({
  allTracks,
  favoriteIds,
  themeColor,
  onPlayTrack,
  onShufflePlay,
  autoUpdateSmartPlaylists = true,
  currentTrack,
  configDoubleClickToPlay,
  onContextMenu,
  selectedPlaylistId,
  onPlaylistSelect,
  onPlaylistClose,
  onPlaylistDeleted,
  onScrollRef,
  initialSearch,
  confirm,
}: PlaylistViewProps) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [playCounts, setPlayCounts] = useState<Record<string, number>>({});
  const [recentPlays, setRecentPlays] = useState<PlayRecord[]>([]);

  const hashToTrack = useMemo(() => {
    const map = new Map<string, FileItem>();
    for (const t of allTracks) {
      if (t.hash) map.set(t.hash, t);
    }
    return map;
  }, [allTracks]);

  // Playlists store paths; looked up once per library update instead of a search per song.
  const pathToTrack = useMemo(() => new Map(allTracks.map((t) => [t.path, t])), [allTracks]);

  // Built-in lists resolve stable song IDs to the tracks currently in the library.
  const fixedPlaylists = useMemo<Playlist[]>(() => {
    const now = new Date().toISOString();

    const recentPaths: string[] = [];
    const seen = new Set<string>();
    for (const rec of recentPlays) {
      if (seen.has(rec.hash)) continue;
      const track = hashToTrack.get(rec.hash);
      if (!track) continue;
      seen.add(rec.hash);
      recentPaths.push(track.path);
      if (recentPaths.length >= FIXED_PLAYLIST_LIMIT) break;
    }

    const mostPaths = Object.entries(playCounts)
      .filter(([hash]) => hashToTrack.has(hash))
      .sort((a, b) => b[1] - a[1])
      .slice(0, FIXED_PLAYLIST_LIMIT)
      .map(([hash]) => hashToTrack.get(hash)!.path);

    const songs = {
      [RECENTLY_PLAYED_ID]: recentPaths,
      [MOST_PLAYED_ID]: mostPaths,
      [FAVORITES_ID]: (favoriteIds ?? []).flatMap((id) => {
        const track = hashToTrack.get(id);
        return track ? [track.path] : [];
      }),
    };
    return builtInPlaylists.map(({ id, name, description }) => ({
      id,
      name,
      description,
      songs: songs[id],
      isFixed: true,
      createdAt: now,
      updatedAt: now,
    }));
  }, [recentPlays, playCounts, favoriteIds, hashToTrack]);

  const allPlaylists = useMemo(
    () => [...fixedPlaylists, ...playlists],
    [fixedPlaylists, playlists],
  );
  const selectedPlaylist = allPlaylists.find((p) => p.id === selectedPlaylistId) ?? null;
  const isFixed = selectedPlaylist?.isFixed ?? false;
  const isSmart = !!selectedPlaylist?.smart;
  const editableSongs = !isFixed && !isSmart;
  const [isCreating, setIsCreating] = useState(false);
  const [smartCreate, setSmartCreate] = useState(false);
  const [createName, setCreateName] = useState("");
  const [smartDialog, setSmartDialog] = useState<{ id: string; mode: "edit" | "copy" }>();
  const [smartBusy, setSmartBusy] = useState(false);
  const [smartError, setSmartError] = useState<{ id: string; message: string }>();
  const [isTransferring, setIsTransferring] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [listSearchQuery, setListSearchQuery] = useState(initialSearch ?? "");
  const [isAddingSongs, setIsAddingSongs] = useState(false);
  const [addSearchQuery, setAddSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState<"custom" | "title" | "artist" | "duration">("custom");
  const [sortDescending, setSortDescending] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [editDescription, setEditDescription] = useState("");

  // Drag and drop state for reordering
  const dragItem = useRef<number | null>(null);
  const dragOverItem = useRef<number | null>(null);

  const scrollAreaRef = useCallback(
    (el: HTMLElement | null) => {
      onScrollRef?.(el);
    },
    [onScrollRef],
  );

  useEffect(() => {
    loadPlaylists();
    loadTrackerData();
    // Reload when a playlist changes elsewhere (e.g. songs added from a right-click menu).
    return window.api.onPlaylistsChanged(loadPlaylists);
  }, []);

  useEffect(() => {
    if (selectedPlaylist) {
      setSortBy(selectedPlaylist.sortBy ?? "custom");
      setSortDescending(selectedPlaylist.sortDescending ?? false);
      setEditDescription(selectedPlaylist.description ?? "");
      setIsEditingDescription(false);
    }
    setSmartDialog(undefined);
    // Only when another playlist is opened, not when this one's songs change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPlaylist?.id]);

  useEffect(() => {
    if (initialSearch !== undefined) setListSearchQuery(initialSearch);
  }, [initialSearch]);

  const loadPlaylists = async () => {
    try {
      const data = await window.api.getPlaylists();
      setPlaylists(data);
    } catch (error) {
      console.error("Failed to load playlists:", error);
    }
  };

  const loadTrackerData = async () => {
    try {
      const [counts, recent] = await Promise.all([
        window.api.getPlayCounts(),
        window.api.getRecentPlays(FIXED_PLAYLIST_LIMIT * 2),
      ]);
      setPlayCounts(counts);
      setRecentPlays(recent);
    } catch (error) {
      console.error("Failed to load tracker data:", error);
    }
  };

  const handleCreatePlaylist = async (name: string) => {
    const playlist = await window.api.createPlaylist(name);
    if (!playlist) return "The playlist couldn't be saved. Try again.";
    setPlaylists((current) => [playlist, ...current.filter(({ id }) => id !== playlist.id)]);
    setIsCreating(false);
  };

  const handleImportPlaylist = async () => {
    setIsTransferring(true);
    try {
      const playlist = await window.api.importPlaylist();
      if (!playlist) return;
      setPlaylists((current) => [playlist, ...current.filter(({ id }) => id !== playlist.id)]);
      onPlaylistSelect(playlist.id);
    } finally {
      setIsTransferring(false);
    }
  };

  const handleExportPlaylist = async ({ name, songs }: Playlist) => {
    setIsTransferring(true);
    try {
      const choice = await confirm({
        title: "Export Playlist",
        message: "How should the playlist refer to your songs?",
        detail:
          "Relative paths can move with your music folder. Absolute paths keep each song’s full location.",
        buttons: ["Relative paths", "Absolute paths", "Cancel"],
        defaultId: 0,
        cancelId: 2,
      });
      if (choice === 0 || choice === 1) {
        await window.api.exportPlaylist(name, songs, choice === 0 ? "relative" : "absolute");
      }
    } finally {
      setIsTransferring(false);
    }
  };

  const handleDeletePlaylist = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const name = playlists.find((p) => p.id === id)?.name ?? "this playlist";
    const answer = await confirm({
      title: "Delete playlist",
      message: `Delete "${name}"?`,
      detail: "The songs stay in your library; only the playlist is removed.",
      buttons: ["Delete", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      dangerId: 0,
    });
    if (answer === 0) {
      try {
        await window.api.deletePlaylist(id);
        setPlaylists(playlists.filter((p) => p.id !== id));
        if (selectedPlaylistId === id) {
          onPlaylistDeleted?.(id);
        }
      } catch (error) {
        console.error("Failed to delete playlist:", error);
      }
    }
  };

  const handleAddSong = async (track: FileItem) => {
    if (!selectedPlaylist || !editableSongs) return;
    try {
      const updated = await window.api.addSongsToPlaylist(selectedPlaylist.id, [track.path]);
      if (updated) setPlaylists(playlists.map((p) => (p.id === updated.id ? updated : p)));
    } catch (error) {
      console.error("Failed to add song:", error);
    }
  };

  const handleRemoveDuplicates = async () => {
    if (!selectedPlaylist || !editableSongs) return;
    await window.api.removePlaylistDuplicates(selectedPlaylist.id);
  };

  const handleRemoveSong = async (indexToRemove: number) => {
    if (!selectedPlaylist || !editableSongs) return;
    try {
      await window.api.removePlaylistEntries(selectedPlaylist.id, selectedPlaylist.songs, [
        indexToRemove,
      ]);
    } catch (error) {
      console.error("Failed to remove song:", error);
    }
  };

  const handleSortEnd = async () => {
    if (
      !selectedPlaylist ||
      !editableSongs ||
      dragItem.current === null ||
      dragOverItem.current === null ||
      dragItem.current === dragOverItem.current
    ) {
      dragItem.current = null;
      dragOverItem.current = null;
      return;
    }

    const newSongs = [...selectedPlaylist.songs];
    const draggedItemContent = newSongs.splice(dragItem.current, 1)[0];
    newSongs.splice(dragOverItem.current, 0, draggedItemContent);

    dragItem.current = null;
    dragOverItem.current = null;

    try {
      const updated = await window.api.updatePlaylist(selectedPlaylist.id, { songs: newSongs });
      setPlaylists(playlists.map((p) => (p.id === updated.id ? updated : p)));
    } catch (error) {
      console.error("Failed to reorder songs:", error);
    }
  };

  const handleSortByChange = async (newSortBy: "custom" | "title" | "artist" | "duration") => {
    setSortBy(newSortBy);
    if (!selectedPlaylist) return;
    const updated = await window.api.updatePlaylist(selectedPlaylist.id, { sortBy: newSortBy });
    if (updated) {
      setPlaylists(playlists.map((p) => (p.id === updated.id ? updated : p)));
    }
  };

  const handleSortDirectionToggle = async () => {
    const newDesc = !sortDescending;
    setSortDescending(newDesc);
    if (!selectedPlaylist) return;
    const updated = await window.api.updatePlaylist(selectedPlaylist.id, {
      sortDescending: newDesc,
    });
    if (updated) {
      setPlaylists(playlists.map((p) => (p.id === updated.id ? updated : p)));
    }
  };

  const handleSaveDescription = async () => {
    if (!selectedPlaylist) return;
    setIsEditingDescription(false);
    if (editDescription === (selectedPlaylist.description ?? "")) return;
    const updated = await window.api.updatePlaylist(selectedPlaylist.id, {
      description: editDescription,
    });
    if (updated) {
      setPlaylists(playlists.map((p) => (p.id === updated.id ? updated : p)));
    }
  };

  const handleCancelDescription = () => {
    setEditDescription(selectedPlaylist?.description ?? "");
    setIsEditingDescription(false);
  };

  const fixedIcon = (playlist: Playlist): React.ReactNode => {
    const icon = builtInPlaylists.find(({ id }) => id === playlist.id)?.icon;
    const Icon = icon ?? IoMusicalNote;
    return <Icon style={{ fontSize: "50px", color: icon ? themeColor : colors.textIcon }} />;
  };

  // Helper to render 2x2 grid of covers
  const renderGridCover = (playlist: Playlist) => {
    const tracks = playlist.songs
      .map((path) => pathToTrack.get(path))
      .filter(Boolean) as FileItem[];
    const covers = tracks.map((t) => t.metadata?.picture).filter(Boolean) as string[];
    const uniqueCovers = Array.from(new Set(covers)).slice(0, 4);

    if (uniqueCovers.length === 0) {
      return (
        <div
          style={{
            width: "100%",
            height: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.borderSubtle,
          }}
        >
          {fixedIcon(playlist)}
        </div>
      );
    }

    if (uniqueCovers.length < 4) {
      return (
        <img
          loading="lazy"
          decoding="async"
          src={`media://${encodeURIComponent(uniqueCovers[0])}`}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      );
    }

    return (
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gridTemplateRows: "1fr 1fr",
          width: "100%",
          height: "100%",
        }}
      >
        {uniqueCovers.map((pic, i) => (
          <img
            loading="lazy"
            decoding="async"
            key={i}
            src={`media://${encodeURIComponent(pic)}`}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ))}
      </div>
    );
  };

  // originalIndex is the song's position in the saved playlist, which can also hold songs that
  // are no longer in the library; removing and reordering use it.
  let filteredTracks = (selectedPlaylist?.songs ?? []).flatMap((path, originalIndex) => {
    const track = pathToTrack.get(path);
    return track ? [{ track, originalIndex }] : [];
  });

  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    filteredTracks = filteredTracks.filter(
      ({ track }) =>
        (track.metadata?.title || track.name).toLowerCase().includes(q) ||
        (track.metadata?.artists?.join(", ") || "").toLowerCase().includes(q),
    );
  }

  if (editableSongs && sortBy !== "custom") {
    filteredTracks.sort((a, b) => {
      let res = 0;
      if (sortBy === "title") {
        res = (a.track.metadata?.title || a.track.name).localeCompare(
          b.track.metadata?.title || b.track.name,
        );
      } else if (sortBy === "artist") {
        res = (a.track.metadata?.artists?.[0] || "").localeCompare(
          b.track.metadata?.artists?.[0] || "",
        );
      } else if (sortBy === "duration") {
        res = (a.track.metadata?.duration || 0) - (b.track.metadata?.duration || 0);
      }
      return sortDescending ? -res : res;
    });
  }

  const listId = selectedPlaylist?.id ?? "";
  const bind = useSongSelection(
    {
      [listId]: filteredTracks.map(({ track, originalIndex }) => ({ track, index: originalIndex })),
    },
    onContextMenu,
    {
      playlist:
        selectedPlaylist && editableSongs
          ? { id: selectedPlaylist.id, paths: selectedPlaylist.songs }
          : undefined,
    },
  );

  if (selectedPlaylist) {
    const tracks = selectedPlaylist.songs.flatMap((path) => {
      const track = pathToTrack.get(path);
      return track ? [track] : [];
    });
    const unavailable = isSmart
      ? selectedPlaylist.songs.filter((path) => !pathToTrack.has(path))
      : [];
    const refreshSmart = async () => {
      if (smartBusy) return;
      setSmartBusy(true);
      setSmartError(undefined);
      try {
        const updated = await window.api.refreshSmartPlaylist(selectedPlaylist.id);
        if (!updated) throw new Error("Smart playlist refresh failed");
        await loadPlaylists();
      } catch {
        setSmartError({
          id: selectedPlaylist.id,
          message: "Couldn’t update the smart playlist. Check its rules and try again.",
        });
      } finally {
        setSmartBusy(false);
      }
    };
    const totalDuration = tracks.reduce((sum, t) => sum + (t.metadata?.duration || 0), 0);
    return (
      <div
        style={{ display: "flex", flexDirection: "column", height: "100%", paddingBottom: "100px" }}
      >
        <div
          style={{
            padding: "20px 30px",
            display: "flex",
            gap: "20px",
            borderBottom: `1px solid ${colors.borderFaint}`,
            backgroundColor: colors.bgSurface,
          }}
        >
          <div
            style={{
              width: "150px",
              height: "150px",
              flexShrink: 0,
              borderRadius: "8px",
              overflow: "hidden",
              boxShadow: `0 4px 15px ${colors.overlay50}`,
            }}
          >
            {renderGridCover(selectedPlaylist)}
          </div>
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-end",
              flex: 1,
              minWidth: 0,
            }}
          >
            <button
              onClick={() => {
                setSearchQuery("");
                onPlaylistClose();
              }}
              style={{
                alignSelf: "flex-start",
                background: "none",
                border: `1px solid ${colors.border}`,
                color: colors.textPrimary,
                padding: "6px 16px",
                borderRadius: "4px",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                gap: "8px",
                marginBottom: "auto",
              }}
            >
              <IoArrowBack /> Back to Playlists
            </button>
            <h1 style={{ margin: "0 0 6px 0", fontSize: "36px" }}>{selectedPlaylist.name}</h1>

            {/* Description */}
            {isFixed ? (
              <div
                style={{
                  color: colors.textDim,
                  fontSize: "14px",
                  marginBottom: "8px",
                  fontStyle: "italic",
                }}
              >
                {selectedPlaylist.description}
              </div>
            ) : isEditingDescription ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "8px",
                  marginBottom: "8px",
                }}
              >
                <textarea
                  autoFocus
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSaveDescription();
                    }
                    if (e.key === "Escape") handleCancelDescription();
                  }}
                  rows={2}
                  placeholder="Add a description..."
                  style={{
                    flex: 1,
                    backgroundColor: colors.bgInput,
                    border: `1px solid ${colors.borderStrong}`,
                    borderRadius: "6px",
                    padding: "6px 10px",
                    color: colors.textTertiary,
                    fontSize: "14px",
                    resize: "none",
                    outline: "none",
                    fontFamily: "inherit",
                  }}
                />
                <button
                  onClick={handleSaveDescription}
                  aria-label="Save description"
                  style={{
                    background: "none",
                    border: "none",
                    color: themeColor,
                    cursor: "pointer",
                    padding: "4px",
                    display: "flex",
                  }}
                >
                  <IoCheckmark size={18} />
                </button>
                <button
                  onClick={handleCancelDescription}
                  aria-label="Cancel"
                  style={{
                    background: "none",
                    border: "none",
                    color: colors.textFaint,
                    cursor: "pointer",
                    padding: "4px",
                    display: "flex",
                  }}
                >
                  <IoClose size={18} />
                </button>
              </div>
            ) : (
              <div
                onClick={() => {
                  setEditDescription(selectedPlaylist.description ?? "");
                  setIsEditingDescription(true);
                }}
                style={{
                  color: selectedPlaylist.description ? colors.textMuted : colors.textIcon,
                  fontSize: "14px",
                  marginBottom: "8px",
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  gap: "6px",
                  minHeight: "20px",
                }}
              >
                <span style={{ fontStyle: selectedPlaylist.description ? "normal" : "italic" }}>
                  {selectedPlaylist.description || "Add a description..."}
                </span>
                <IoPencil size={12} style={{ color: colors.textIcon, flexShrink: 0 }} />
              </div>
            )}

            <div style={{ color: colors.textDim, fontSize: "14px" }}>
              {tracks.length} songs • {Math.floor(totalDuration / 60)} mins
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", marginTop: "15px" }}>
              <button
                disabled={tracks.length === 0}
                onClick={() => tracks.length > 0 && onPlayTrack(tracks[0], tracks)}
                style={{
                  backgroundColor: themeColor,
                  color: colors.textPrimary,
                  border: "none",
                  padding: "8px 24px",
                  borderRadius: "20px",
                  fontWeight: "bold",
                  cursor: tracks.length === 0 ? "not-allowed" : "pointer",
                  opacity: tracks.length === 0 ? 0.5 : 1,
                }}
              >
                Play
              </button>
              <button
                type="button"
                disabled={!tracks.length || isTransferring}
                onClick={() => handleExportPlaylist(selectedPlaylist)}
                style={{
                  ...transferButtonStyle,
                  cursor: !tracks.length || isTransferring ? "not-allowed" : "pointer",
                  opacity: !tracks.length || isTransferring ? 0.5 : 1,
                }}
              >
                <IoShareOutline /> Export Playlist
              </button>
              {editableSongs && (
                <button
                  onClick={() => setIsAddingSongs(true)}
                  style={{
                    backgroundColor: "transparent",
                    color: colors.textPrimary,
                    border: `1px solid ${colors.textPrimary}`,
                    padding: "8px 24px",
                    borderRadius: "20px",
                    fontWeight: "bold",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <IoAdd /> Add Songs
                </button>
              )}
              {editableSongs && (
                <button
                  onClick={handleRemoveDuplicates}
                  title="Remove songs that appear more than once (keeps the first copy)"
                  style={{
                    backgroundColor: "transparent",
                    color: colors.textPrimary,
                    border: `1px solid ${colors.textPrimary}`,
                    padding: "8px 24px",
                    borderRadius: "20px",
                    fontWeight: "bold",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    gap: "5px",
                  }}
                >
                  <IoCopyOutline /> Remove Duplicates
                </button>
              )}
              {selectedPlaylist.smart && (
                <>
                  {onShufflePlay && (
                    <button
                      type="button"
                      style={transferButtonStyle}
                      disabled={!tracks.length}
                      onClick={() => onShufflePlay(tracks)}
                    >
                      Shuffle
                    </button>
                  )}
                  <button
                    type="button"
                    style={transferButtonStyle}
                    onClick={() => setSmartDialog({ id: selectedPlaylist.id, mode: "edit" })}
                  >
                    Edit rules
                  </button>
                  <button
                    type="button"
                    style={transferButtonStyle}
                    disabled={smartBusy || selectedPlaylist.smart.status === "missing-source"}
                    onClick={() => void refreshSmart()}
                  >
                    {smartBusy ? "Updating…" : "Update now"}
                  </button>
                  <button
                    type="button"
                    style={transferButtonStyle}
                    onClick={() => setSmartDialog({ id: selectedPlaylist.id, mode: "copy" })}
                  >
                    Copy to Regular Playlist
                  </button>
                </>
              )}
            </div>
            {selectedPlaylist.smart && (
              <div style={{ color: colors.textMuted, marginTop: 8 }} aria-live="polite">
                <span>
                  Last updated {new Date(selectedPlaylist.smart.lastUpdated).toLocaleString()}
                </span>
                {!autoUpdateSmartPlaylists && <div>Automatic updates are off.</div>}
                {selectedPlaylist.smart.status === "pending" && (
                  <div>Rule changes will apply on the next update.</div>
                )}
                {selectedPlaylist.smart.status === "missing-source" && (
                  <div>A source playlist is missing. Edit the rules to resume updates.</div>
                )}
                {selectedPlaylist.smartOffline && (
                  <div>A library folder is offline. Update now uses the available library.</div>
                )}
                {smartError?.id === selectedPlaylist.id && (
                  <div role="alert">{smartError.message}</div>
                )}
                {!!unavailable.length && (
                  <details>
                    <summary>
                      {unavailable.length} unavailable{" "}
                      {unavailable.length === 1 ? "track" : "tracks"}
                    </summary>
                    <ul>
                      {unavailable.map((path, index) => (
                        <li key={index} title={path}>
                          {path.split(/[\\/]/).pop() || path}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}
          </div>
        </div>

        <div
          style={{
            padding: "10px 30px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            borderBottom: `1px solid ${colors.borderFaint}`,
          }}
        >
          <div style={{ position: "relative", width: "250px" }}>
            <IoSearch
              style={{
                position: "absolute",
                left: "10px",
                top: "50%",
                transform: "translateY(-50%)",
                color: colors.textDim,
              }}
            />
            <input
              type="text"
              placeholder="Search in playlist..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{
                width: "100%",
                backgroundColor: colors.bgControl,
                border: `1px solid ${colors.borderSubtle}`,
                borderRadius: "20px",
                padding: "8px 15px 8px 35px",
                color: colors.textPrimary,
                outline: "none",
              }}
            />
          </div>
          {editableSongs && (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                backgroundColor: colors.bgControl,
                padding: "4px 12px",
                borderRadius: "20px",
                border: `1px solid ${colors.borderSubtle}`,
              }}
            >
              <span style={{ fontSize: "12px", color: colors.textDim }}>Sort by:</span>
              <select
                value={sortBy}
                onChange={(e) => handleSortByChange(e.target.value as typeof sortBy)}
                style={{
                  backgroundColor: "transparent",
                  color: colors.textPrimary,
                  border: "none",
                  fontSize: "13px",
                  cursor: "pointer",
                  outline: "none",
                }}
              >
                <option value="custom" style={{ backgroundColor: colors.bgControl }}>
                  Custom Order
                </option>
                <option value="title" style={{ backgroundColor: colors.bgControl }}>
                  Title
                </option>
                <option value="artist" style={{ backgroundColor: colors.bgControl }}>
                  Artist
                </option>
                <option value="duration" style={{ backgroundColor: colors.bgControl }}>
                  Duration
                </option>
              </select>
              {sortBy !== "custom" && (
                <button
                  onClick={handleSortDirectionToggle}
                  aria-label="Reverse sort order"
                  aria-pressed={sortDescending}
                  style={{
                    background: "none",
                    border: "none",
                    color: sortDescending ? themeColor : colors.textDim,
                    display: "flex",
                    alignItems: "center",
                    cursor: "pointer",
                    fontSize: "16px",
                  }}
                >
                  <IoSwapVertical />
                </button>
              )}
            </div>
          )}
        </div>

        <div
          style={{ flex: 1, overflowY: "auto", padding: "10px 0" }}
          key="detail"
          ref={scrollAreaRef}
        >
          {selectedPlaylist.id === FAVORITES_ID && favoriteIds && tracks.length === 0 && (
            <p style={{ margin: "16px", color: colors.textMuted }}>
              Use the heart in the playback bar or choose Add to Favorites from a song’s right-click
              menu.
            </p>
          )}
          <VirtualGrid
            items={filteredTracks}
            gap={0}
            estimateRowHeight={61}
            getKey={({ track, originalIndex }) => `${track.path}-${originalIndex}`}
            renderItem={({ track, originalIndex }, i) => (
              <div
                {...bind(listId, i)}
                draggable={editableSongs && sortBy === "custom" && !searchQuery}
                onDragStart={() => (dragItem.current = originalIndex)}
                onDragEnter={() => (dragOverItem.current = originalIndex)}
                onDragEnd={handleSortEnd}
                // A row dragged far enough is unmounted and may never get dragend; the drop target
                // finishes the move instead (handleSortEnd only acts once).
                onDrop={handleSortEnd}
                onDragOver={(e) => e.preventDefault()}
                onClick={() => !configDoubleClickToPlay && onPlayTrack(track, tracks)}
                onDoubleClick={() => configDoubleClickToPlay && onPlayTrack(track, tracks)}
                onContextMenu={(e) => onContextMenu?.(e, track)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "15px",
                  padding: "10px 30px",
                  cursor: "pointer",
                  borderBottom: `1px solid ${colors.borderFaint}`,
                  backgroundColor:
                    currentTrack?.path === track.path ? `${themeColor}22` : "transparent",
                }}
                onMouseOver={(e) =>
                  (e.currentTarget.style.backgroundColor =
                    currentTrack?.path === track.path ? `${themeColor}33` : colors.bgControl)
                }
                onMouseOut={(e) =>
                  (e.currentTarget.style.backgroundColor =
                    currentTrack?.path === track.path ? `${themeColor}22` : "transparent")
                }
              >
                <div style={{ width: "30px", textAlign: "center", color: colors.textFaint }}>
                  {i + 1}
                </div>
                <div
                  style={{
                    width: "40px",
                    height: "40px",
                    backgroundColor: colors.borderSubtle,
                    borderRadius: "4px",
                    overflow: "hidden",
                    flexShrink: 0,
                  }}
                >
                  {track.metadata?.picture ? (
                    <img
                      loading="lazy"
                      decoding="async"
                      src={`media://${encodeURIComponent(track.metadata.picture)}`}
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        height: "100%",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <IoMusicalNote color={colors.textIcon} />
                    </div>
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      color: currentTrack?.path === track.path ? themeColor : colors.textPrimary,
                      fontWeight: "bold",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {track.metadata?.title || track.name}
                  </div>
                  <div
                    title={formatArtists(track.metadata?.artists).full}
                    style={{
                      flex: 1,
                      color: colors.textDim,
                      fontSize: "14px",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {formatArtists(track.metadata?.artists).display}
                  </div>
                </div>
                <div style={{ color: colors.textFaint, fontSize: "13px", padding: "0 20px" }}>
                  {track.metadata?.duration
                    ? `${Math.floor(track.metadata.duration / 60)}:${Math.floor(
                        track.metadata.duration % 60,
                      )
                        .toString()
                        .padStart(2, "0")}`
                    : "-:--"}
                </div>
                {editableSongs && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveSong(originalIndex);
                    }}
                    aria-label="Remove from playlist"
                    style={{
                      background: "none",
                      border: "none",
                      color: colors.textFaint,
                      cursor: "pointer",
                      padding: "5px",
                    }}
                  >
                    <IoTrash />
                  </button>
                )}
              </div>
            )}
          />
        </div>

        {isAddingSongs && (
          <div
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: colors.overlay80,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 1000,
            }}
          >
            <div
              style={{
                backgroundColor: colors.bgSurface,
                width: "600px",
                height: "70vh",
                borderRadius: "12px",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
                border: `1px solid ${colors.borderSubtle}`,
              }}
            >
              <div
                style={{
                  padding: "20px",
                  borderBottom: `1px solid ${colors.borderSubtle}`,
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                }}
              >
                <h3 style={{ margin: 0 }}>Add Songs</h3>
                <button
                  onClick={() => setIsAddingSongs(false)}
                  aria-label="Close"
                  style={{
                    background: "none",
                    border: "none",
                    color: colors.textDim,
                    cursor: "pointer",
                    fontSize: "16px",
                  }}
                >
                  ✕
                </button>
              </div>
              <div style={{ padding: "20px", borderBottom: `1px solid ${colors.borderSubtle}` }}>
                <input
                  type="text"
                  placeholder="Search library..."
                  value={addSearchQuery}
                  onChange={(e) => setAddSearchQuery(e.target.value)}
                  style={{
                    width: "100%",
                    backgroundColor: colors.bgControl,
                    border: `1px solid ${colors.border}`,
                    borderRadius: "8px",
                    padding: "10px 15px",
                    color: colors.textPrimary,
                    outline: "none",
                  }}
                />
              </div>
              <div style={{ flex: 1, overflowY: "auto", padding: "10px" }}>
                <VirtualGrid
                  items={allTracks.filter(
                    (t) =>
                      (t.metadata?.title || t.name)
                        .toLowerCase()
                        .includes(addSearchQuery.toLowerCase()) ||
                      (t.metadata?.artists?.join(", ") || "")
                        .toLowerCase()
                        .includes(addSearchQuery.toLowerCase()),
                  )}
                  gap={0}
                  estimateRowHeight={58}
                  getKey={(track) => track.path}
                  renderItem={(track) => {
                    const isAdded = selectedPlaylist.songs.includes(track.path);
                    return (
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "15px",
                          padding: "10px",
                          borderBottom: `1px solid ${colors.borderFaint}`,
                        }}
                      >
                        <div style={{ flex: 1, overflow: "hidden" }}>
                          <div
                            style={{
                              fontWeight: "bold",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {track.metadata?.title || track.name}
                          </div>
                          <div
                            title={formatArtists(track.metadata?.artists).full}
                            style={{
                              color: colors.textDim,
                              fontSize: "12px",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {formatArtists(track.metadata?.artists).display}
                          </div>
                        </div>
                        <button
                          disabled={isAdded}
                          onClick={() => handleAddSong(track)}
                          style={{
                            backgroundColor: isAdded ? colors.borderSubtle : themeColor,
                            color: colors.textPrimary,
                            border: "none",
                            padding: "6px 16px",
                            borderRadius: "20px",
                            cursor: isAdded ? "default" : "pointer",
                            opacity: isAdded ? 0.5 : 1,
                          }}
                        >
                          {isAdded ? "Added" : "Add"}
                        </button>
                      </div>
                    );
                  }}
                />
              </div>
            </div>
          </div>
        )}
        {smartDialog?.id === selectedPlaylist.id && smartDialog.mode === "edit" && (
          <Suspense fallback={<p role="status">Opening the rule editor…</p>}>
            <SmartPlaylistEditor
              playlist={selectedPlaylist}
              tracks={allTracks}
              onClose={() => setSmartDialog(undefined)}
              onSaved={() => {
                setSmartDialog(undefined);
                void loadPlaylists();
              }}
            />
          </Suspense>
        )}
        {smartDialog?.id === selectedPlaylist.id && smartDialog.mode === "copy" && (
          <PlaylistNameDialog
            title="Copy to Regular Playlist"
            submitLabel="Copy"
            themeColor={themeColor}
            initialName={`${selectedPlaylist.name} Copy`}
            summary={`${selectedPlaylist.songs.length} saved tracks${unavailable.length ? `, including ${unavailable.length} unavailable` : ""}.`}
            onCancel={() => setSmartDialog(undefined)}
            onSave={async (name) => {
              const copy = await window.api.copySmartPlaylist(selectedPlaylist.id, name);
              if (!copy) return "Couldn’t copy the smart playlist. Try again.";
              setPlaylists((current) => [copy, ...current.filter(({ id }) => id !== copy.id)]);
              setSmartDialog(undefined);
              onPlaylistSelect(copy.id);
            }}
          />
        )}
      </div>
    );
  }

  const filteredPlaylists = listSearchQuery
    ? allPlaylists.filter((p) => p.name.toLowerCase().includes(listSearchQuery.toLowerCase()))
    : allPlaylists;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%" }}>
      <div
        style={{
          padding: "20px 30px",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          borderBottom: `1px solid ${colors.borderFaint}`,
          backgroundColor: colors.bgSurface,
        }}
      >
        <h2 style={{ margin: 0 }}>Playlists</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "12px", alignItems: "center" }}>
          <div style={{ position: "relative" }}>
            <IoSearch
              style={{
                position: "absolute",
                left: "10px",
                top: "50%",
                transform: "translateY(-50%)",
                color: colors.textDim,
                fontSize: "14px",
              }}
            />
            <input
              type="text"
              placeholder="Search playlists..."
              value={listSearchQuery}
              onChange={(e) => setListSearchQuery(e.target.value)}
              style={{
                backgroundColor: colors.bgControl,
                border: `1px solid ${colors.borderSubtle}`,
                borderRadius: "20px",
                padding: "7px 14px 7px 32px",
                color: colors.textPrimary,
                outline: "none",
                fontSize: "13px",
                width: "200px",
              }}
            />
          </div>
          <button
            type="button"
            disabled={isTransferring}
            onClick={handleImportPlaylist}
            style={{
              ...transferButtonStyle,
              cursor: isTransferring ? "not-allowed" : "pointer",
              opacity: isTransferring ? 0.5 : 1,
            }}
          >
            <IoDownloadOutline /> Import Playlist
          </button>
          <button
            onClick={() => {
              setCreateName("");
              setSmartCreate(false);
              setIsCreating(true);
            }}
            style={{
              backgroundColor: themeColor,
              color: colors.textPrimary,
              border: "none",
              padding: "8px 20px",
              borderRadius: "20px",
              fontWeight: "bold",
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              gap: "5px",
            }}
          >
            <IoAdd /> New Playlist
          </button>
        </div>
      </div>

      <div
        style={{ flex: 1, overflowY: "auto", padding: "30px", paddingBottom: "120px" }}
        key="grid"
        ref={scrollAreaRef}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
            gap: "25px",
          }}
        >
          {filteredPlaylists.map((playlist) => (
            <div
              key={playlist.id}
              onClick={() => onPlaylistSelect(playlist.id)}
              style={{
                backgroundColor: colors.bgElevated,
                padding: "20px",
                borderRadius: "12px",
                cursor: "pointer",
                textAlign: "center",
                transition: "all 0.2s",
                border: `1px solid ${colors.borderSubtle}`,
                position: "relative",
              }}
              onMouseOver={(e) => {
                e.currentTarget.style.backgroundColor = colors.bgHover;
                e.currentTarget.style.transform = "translateY(-5px)";
              }}
              onMouseOut={(e) => {
                e.currentTarget.style.backgroundColor = colors.bgElevated;
                e.currentTarget.style.transform = "translateY(0)";
              }}
            >
              <div
                style={{
                  width: "100%",
                  aspectRatio: "1/1",
                  backgroundColor: colors.borderSubtle,
                  borderRadius: "8px",
                  margin: "0 auto 15px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  boxShadow: `0 4px 10px ${colors.overlay30}`,
                }}
              >
                {renderGridCover(playlist)}
              </div>
              <div
                style={{
                  fontWeight: "bold",
                  marginBottom: "5px",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {playlist.smart && (
                  <IoSparkles
                    role="img"
                    aria-label="Smart playlist"
                    title="Smart playlist"
                    style={{ color: themeColor, marginRight: 6, verticalAlign: "middle" }}
                  />
                )}
                {playlist.name}
              </div>
              <div style={{ fontSize: "12px", color: colors.textDim }}>
                {playlist.songs.length} songs
              </div>
              {!playlist.isFixed && (
                <button
                  onClick={(e) => handleDeletePlaylist(playlist.id, e)}
                  aria-label={`Delete playlist "${playlist.name}"`}
                  style={{
                    position: "absolute",
                    top: "10px",
                    right: "10px",
                    background: colors.overlay50,
                    border: "none",
                    color: colors.danger,
                    borderRadius: "50%",
                    width: "30px",
                    height: "30px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    opacity: 0.8,
                  }}
                  onMouseOver={(e) => (e.currentTarget.style.opacity = "1")}
                  onMouseOut={(e) => (e.currentTarget.style.opacity = "0.8")}
                >
                  <IoTrash />
                </button>
              )}
            </div>
          ))}
          {filteredPlaylists.length === 0 && (
            <div
              style={{
                gridColumn: "1 / -1",
                textAlign: "center",
                padding: "50px",
                color: colors.textFaint,
              }}
            >
              {listSearchQuery
                ? `No playlists matching "${listSearchQuery}"`
                : "No playlists found. Create one to get started!"}
            </div>
          )}
        </div>
      </div>

      {isCreating && !smartCreate && (
        <PlaylistNameDialog
          title="Create New Playlist"
          submitLabel="Create"
          themeColor={themeColor}
          initialName={createName}
          onSmartType={(name) => {
            setCreateName(name);
            setSmartCreate(true);
          }}
          onCancel={() => setIsCreating(false)}
          onSave={handleCreatePlaylist}
        />
      )}
      {isCreating && smartCreate && (
        <Suspense fallback={<p role="status">Opening the rule editor…</p>}>
          <SmartPlaylistEditor
            tracks={allTracks}
            initialName={createName}
            onRegular={(name) => {
              setCreateName(name);
              setSmartCreate(false);
            }}
            onClose={() => setIsCreating(false)}
            onSaved={(playlist) => {
              setPlaylists((current) => [
                playlist,
                ...current.filter(({ id }) => id !== playlist.id),
              ]);
              setIsCreating(false);
              onPlaylistSelect(playlist.id);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
