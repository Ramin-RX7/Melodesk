import { tagFormat } from "../../../utils/mediaFormats";
import { useMemo, type MouseEvent, type RefCallback } from "react";
import type { FileItem, CoverArtScope } from "../../types";
import type { LibraryHealthCategory, UnavailablePlaylist } from "../../../types/libraryHealth";
import type { useDuplicateScan } from "../../../hooks/useDuplicateScan";
import { songRows, useSongSelection, type SongMenu } from "../../../hooks/useSongSelection";
import { useAlbumCovers } from "../../../hooks/useArtistPictures";
import { VirtualGrid } from "../VirtualGrid";
import { PlaylistHealth } from "./PlaylistHealth";
import {
  healthTagFields,
  readLibraryHealth,
  verifiedGroups,
  type HealthTag,
} from "./libraryHealth.utils";
import styles from "./LibraryHealth.module.css";

const categories = {
  artwork: "Missing artwork",
  tags: "Empty tags",
  duplicates: "Duplicates",
  playlists: "Unavailable playlists",
};
const labels = { title: "Title", artist: "Artist", album: "Album" };
const progressLabels = {
  checking: "Checking files",
  hashing: "Reading possible copies",
  verifying: "Comparing matching files",
};
const scanMessages = {
  cancelled: "Duplicate check cancelled.",
  busy: "A duplicate check is already running.",
  failed: "Couldn’t check for identical files.",
};
const noCopies: FileItem[][] = [];

export type HealthViewOptions = {
  category: LibraryHealthCategory;
  tag: HealthTag | "all";
  duplicateMode: "likely" | "identical";
  playlistId: string;
};
export const initialHealthView: HealthViewOptions = {
  category: "artwork",
  tag: "all",
  duplicateMode: "likely",
  playlistId: "",
};

type Props = {
  tracks: FileItem[];
  minimum: number;
  scanning: boolean;
  options: HealthViewOptions;
  duplicates: ReturnType<typeof useDuplicateScan>;
  playlists: UnavailablePlaylist[] | undefined;
  playlistError: boolean;
  onOptions: (options: HealthViewOptions) => void;
  onContextMenu: SongMenu;
  onDetails: (track: FileItem) => void;
  onArtwork: (scope: CoverArtScope) => void;
  onReveal: (path: string) => void;
  onOpenPlaylist: (id: string) => void;
  onRemoveEntries: (playlist: UnavailablePlaylist, indices: number[]) => Promise<boolean>;
  onScrollRef: RefCallback<HTMLDivElement>;
};
type Row =
  | { kind: "heading"; key: string; caption: string }
  | { kind: "album"; name: string; count: number }
  | { kind: "track"; track: FileItem; issue?: string; compare?: boolean };

const titleOf = ({ metadata, name }: FileItem) => metadata?.title?.trim() || name;
const detailOf = ({ metadata, name }: FileItem) =>
  [
    metadata?.format || (name.includes(".") && name.split(".").pop()?.toUpperCase()),
    metadata?.duration === undefined ? undefined : `${metadata.duration.toFixed(1)} s`,
    metadata?.fileSize === undefined ? undefined : `${metadata.fileSize.toLocaleString()} bytes`,
  ]
    .filter(Boolean)
    .join(" · ");

export function LibraryHealthView({
  tracks,
  minimum,
  scanning,
  options,
  duplicates,
  playlists,
  playlistError,
  onOptions,
  onContextMenu,
  onDetails,
  onArtwork,
  onReveal,
  onOpenPlaylist,
  onRemoveEntries,
  onScrollRef,
}: Props) {
  const { category, tag, duplicateMode } = options;
  const albumCovers = useAlbumCovers(true);
  const health = useMemo(
    () => readLibraryHealth(tracks, albumCovers, minimum),
    [tracks, albumCovers, minimum],
  );
  const result = duplicates.result;
  const exact = useMemo(
    () => (result?.status === "done" ? verifiedGroups(result.groups, tracks) : noCopies),
    [result, tracks],
  );
  const groups = duplicateMode === "likely" ? health.likely : exact;
  const rows = useMemo<Row[]>(() => {
    if (category === "artwork") {
      return [
        {
          kind: "heading",
          key: "tracks",
          caption: `Tracks without embedded art (${health.missingArtwork.length})`,
        },
        ...health.missingArtwork.map((track) => ({ kind: "track" as const, track })),
        {
          kind: "heading",
          key: "albums",
          caption: `Albums without a display cover (${health.missingAlbums.length})`,
        },
        ...health.missingAlbums.map(([name, count]) => ({ kind: "album" as const, name, count })),
      ];
    }
    if (category === "tags")
      return health.missingTags
        .filter(({ fields }) => tag === "all" || fields.includes(tag))
        .map(({ track, fields }) => ({
          kind: "track",
          track,
          issue: `Missing ${fields.map((field) => labels[field]).join(", ")}`,
        }));
    if (category === "duplicates")
      return groups.flatMap((group, index): Row[] => [
        {
          kind: "heading",
          key: `duplicate-${index}`,
          caption: `${titleOf(group[0])} · ${group.length} files`,
        },
        ...group.map((track) => ({ kind: "track" as const, track, compare: true })),
      ]);
    return [];
  }, [category, groups, health, tag]);
  const selectable = useMemo(() => {
    const songs = rows.flatMap((row) => (row.kind === "track" ? [row.track] : []));
    return {
      lists: { [category + (category === "duplicates" ? duplicateMode : "")]: songRows(songs) },
      indices: new Map(songs.map((song, index) => [song.path, index])),
    };
  }, [rows, category, duplicateMode]);
  const bind = useSongSelection(selectable.lists, onContextMenu);
  const change = (next: HealthViewOptions) => onOptions(next);
  const counts = {
    artwork: health.missingArtwork.length + health.missingAlbums.length,
    tags: health.missingTags.length,
    duplicates: `${health.likely.length} likely${result?.status === "done" ? ` · ${exact.length} identical` : ""}`,
    playlists: playlists?.length ?? "—",
  };
  const showContext = (event: MouseEvent, track: FileItem) => onContextMenu(event, track);

  return (
    <div ref={onScrollRef} className={styles.page}>
      <h2>Library Health</h2>
      <div className={styles.categories} aria-label="Library health categories" role="group">
        {(Object.keys(categories) as LibraryHealthCategory[]).map((key) => (
          <button
            type="button"
            key={key}
            aria-pressed={category === key}
            onClick={() => change({ ...options, category: key })}
          >
            {categories[key]} <span>{counts[key]}</span>
          </button>
        ))}
      </div>
      {scanning && (
        <p role="status" className={styles.empty}>
          Library scan in progress. Results will refresh when it finishes.
        </p>
      )}
      {category === "tags" && (
        <div className={styles.controls} role="group" aria-label="Missing tag filters">
          <button
            type="button"
            aria-pressed={tag === "all"}
            onClick={() => change({ ...options, tag: "all" })}
          >
            All
          </button>
          {healthTagFields.map((field) => (
            <button
              type="button"
              key={field}
              aria-pressed={tag === field}
              onClick={() => change({ ...options, tag: field })}
            >
              {labels[field]}
            </button>
          ))}
        </div>
      )}
      {category === "duplicates" && (
        <>
          <div className={styles.controls}>
            <button
              type="button"
              aria-pressed={duplicateMode === "likely"}
              onClick={() => change({ ...options, duplicateMode: "likely" })}
            >
              Likely matches
            </button>
            <button
              type="button"
              aria-pressed={duplicateMode === "identical"}
              onClick={() => change({ ...options, duplicateMode: "identical" })}
            >
              Identical files
            </button>
            {duplicates.progress ? (
              <button type="button" onClick={() => void duplicates.cancel()}>
                Cancel check
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  change({ ...options, duplicateMode: "identical" });
                  void duplicates.start();
                }}
              >
                Check for identical files
              </button>
            )}
          </div>
          {duplicates.progress && (
            <p role="status">
              {progressLabels[duplicates.progress.phase]} · {duplicates.progress.processed} /{" "}
              {duplicates.progress.total}
            </p>
          )}
          {result && result.status !== "done" && <p role="status">{scanMessages[result.status]}</p>}
          {result?.status === "done" && result.skipped > 0 && (
            <p role="status">{result.skipped} files could not be checked.</p>
          )}
        </>
      )}
      {category === "playlists" ? (
        playlists ? (
          <PlaylistHealth
            playlists={playlists}
            selectedId={options.playlistId}
            onSelect={(playlistId) => change({ ...options, playlistId })}
            onOpenPlaylist={onOpenPlaylist}
            onRemove={onRemoveEntries}
          />
        ) : (
          <p role="status">{playlistError ? "Couldn’t check playlists." : "Checking playlists…"}</p>
        )
      ) : (
        <>
          {((category === "artwork" && !counts.artwork) ||
            (category === "tags" && !rows.length)) && (
            <p className={styles.empty}>
              No {category === "artwork" ? "missing artwork" : "missing tags"} found.
            </p>
          )}
          {category === "duplicates" &&
            !rows.length &&
            !duplicates.progress &&
            (duplicateMode === "likely" || result?.status === "done") && (
              <p className={styles.empty}>
                No {duplicateMode === "likely" ? "likely matches" : "identical files"} found.
              </p>
            )}
          <VirtualGrid
            items={rows}
            gap={5}
            estimateRowHeight={64}
            getKey={(row) =>
              row.kind === "heading"
                ? row.key
                : row.kind === "album"
                  ? `album:${row.name}`
                  : row.track.path
            }
            renderItem={(row) => {
              if (row.kind === "heading") return <h3 className={styles.heading}>{row.caption}</h3>;
              if (row.kind === "album")
                return (
                  <div className={styles.row}>
                    <span className={styles.rowText}>
                      <strong>{row.name}</strong>
                      <small>{row.count} tracks</small>
                    </span>
                    <button
                      type="button"
                      onClick={() => onArtwork({ type: "album", name: row.name })}
                    >
                      Edit album cover
                    </button>
                  </div>
                );
              const { track } = row;
              return (
                <div
                  className={styles.row}
                  {...bind(
                    category + (category === "duplicates" ? duplicateMode : ""),
                    selectable.indices.get(track.path)!,
                  )}
                  onContextMenu={(event) => showContext(event, track)}
                >
                  <span className={styles.rowText}>
                    <strong>{titleOf(track)}</strong>
                    <small>
                      {row.issue || (row.compare ? detailOf(track) : track.metadata?.artist)}
                    </small>
                    {row.compare && <small>{track.path}</small>}
                  </span>
                  {category === "artwork" && tagFormat(track.path) && (
                    <button
                      type="button"
                      onClick={() => onArtwork({ type: "song", path: track.path })}
                    >
                      Edit cover
                    </button>
                  )}
                  {row.compare && (
                    <button type="button" onClick={() => onReveal(track.path)}>
                      Show in folder
                    </button>
                  )}
                  <button type="button" onClick={() => onDetails(track)}>
                    Song details
                  </button>
                </div>
              );
            }}
          />
        </>
      )}
    </div>
  );
}
