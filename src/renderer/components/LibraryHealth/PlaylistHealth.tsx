import { useState } from "react";
import type { UnavailablePlaylist } from "../../../types/libraryHealth";
import { VirtualGrid } from "../VirtualGrid";
import styles from "./LibraryHealth.module.css";

type Props = {
  playlists: UnavailablePlaylist[];
  selectedId: string;
  onSelect: (id: string) => void;
  onOpenPlaylist: (id: string) => void;
  onRemove: (playlist: UnavailablePlaylist, indices: number[]) => Promise<boolean>;
};

function PlaylistReview({
  playlist,
  onOpenPlaylist,
  onRemove,
}: Pick<Props, "onOpenPlaylist" | "onRemove"> & {
  playlist: UnavailablePlaylist;
}) {
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const available = playlist.entries.filter(({ offline }) => !offline);
  const checked = available.filter(({ index }) => picked.has(index)).map(({ index }) => index);
  const toggle = (index: number) =>
    setPicked((previous) => {
      const next = new Set(previous);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  const remove = async () => {
    setBusy(true);
    try {
      if (await onRemove(playlist, checked)) setPicked(new Set());
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className={styles.controls}>
        <button type="button" onClick={() => onOpenPlaylist(playlist.id)}>
          Open playlist
        </button>
        <button
          type="button"
          disabled={!available.length || busy}
          onClick={() => {
            setPicked(
              checked.length === available.length
                ? new Set()
                : new Set(available.map(({ index }) => index)),
            );
          }}
        >
          {available.length > 0 && checked.length === available.length
            ? "Clear selection"
            : "Select removable entries"}
        </button>
        <button type="button" disabled={!checked.length || busy} onClick={() => void remove()}>
          {busy ? "Removing…" : `Remove selected (${checked.length})`}
        </button>
      </div>
      <VirtualGrid
        items={playlist.entries}
        gap={5}
        estimateRowHeight={62}
        getKey={({ index }) => index}
        renderItem={({ path, index, offline }) => (
          <label className={styles.row}>
            <input
              type="checkbox"
              checked={picked.has(index) && !offline}
              disabled={offline || busy}
              onChange={() => toggle(index)}
            />
            <span className={styles.rowText}>
              <strong>{path.split(/[\\/]/).pop() || path}</strong>
              <small>
                Position {index + 1}
                {offline ? " · Library folder offline" : ""}
              </small>
              <small>{path}</small>
            </span>
          </label>
        )}
      />
    </>
  );
}

export function PlaylistHealth({
  playlists,
  selectedId,
  onSelect,
  onOpenPlaylist,
  onRemove,
}: Props) {
  const playlist = playlists.find(({ id }) => id === selectedId) ?? playlists[0];
  if (!playlist) return <p className={styles.empty}>No unavailable playlist entries.</p>;
  return (
    <>
      <label className={styles.picker}>
        Playlist
        <select value={playlist.id} onChange={(event) => onSelect(event.target.value)}>
          {playlists.map(({ id, name, entries }) => (
            <option key={id} value={id}>
              {name} ({entries.length})
            </option>
          ))}
        </select>
      </label>
      <PlaylistReview
        key={JSON.stringify([playlist.id, playlist.songs, playlist.entries])}
        playlist={playlist}
        onOpenPlaylist={onOpenPlaylist}
        onRemove={onRemove}
      />
    </>
  );
}
