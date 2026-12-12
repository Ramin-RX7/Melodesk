import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { FileItem } from "../renderer/types";

export type SongRow = { track: FileItem; index: number };
export type SongSelection = {
  rows: SongRow[];
  isCurrent: () => boolean;
  clear: () => void;
  enter: () => void;
  playlist?: { id: string; paths: string[] };
  queue?: boolean;
};
export type SongMenu = (event: MouseEvent, song: FileItem, selection?: SongSelection) => void;

const selectionEvent = "melodesk-start-selection";
const signature = (rows: readonly SongRow[]) =>
  JSON.stringify(rows.map(({ track, index }) => [track.path, index]));

export function useSongSelection(
  lists: Record<string, readonly SongRow[]>,
  onMenu?: SongMenu,
  source: Pick<SongSelection, "queue" | "playlist"> = {},
) {
  const id = useRef(Symbol());
  const latest = useRef(lists);
  latest.current = lists;
  const alive = useRef(false);
  const version = useRef(0);
  const lastClicked = useRef<{ list: string; rows: readonly SongRow[]; index: number } | undefined>(
    undefined,
  );
  const [selection, setSelection] = useState<{
    list: string;
    key: string;
    indices: Set<number>;
    anchor: number;
    mouse: boolean;
  }>();
  const current =
    selection && lists[selection.list] && signature(lists[selection.list]) === selection.key
      ? selection
      : undefined;
  const clear = () => {
    version.current++;
    setSelection(undefined);
  };

  useEffect(() => {
    alive.current = true;
    const closeOther = (event: Event) => {
      if ((event as CustomEvent).detail !== id.current) {
        version.current++;
        setSelection(undefined);
      }
    };
    window.addEventListener(selectionEvent, closeOther);
    return () => {
      alive.current = false;
      window.removeEventListener(selectionEvent, closeOther);
    };
  }, []);

  useEffect(() => {
    if (selection && !current) {
      version.current++;
      setSelection(undefined);
    }
  }, [selection, current]);

  useEffect(() => {
    if (!current) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector('[role="dialog"], [role="alertdialog"]')
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      version.current++;
      setSelection(undefined);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [current]);

  return (list: string, index: number) => {
    const rows = lists[list];
    const row = rows?.[index];
    if (!row) return {};
    const active = current?.list === list ? current : undefined;
    const select = (range: boolean, additive: boolean, mouse: boolean) => {
      const indices = additive ? new Set(active?.indices) : new Set<number>();
      const key = signature(rows);
      const previous = lastClicked.current;
      const anchor = range
        ? (active?.anchor ??
          (previous?.list === list && (previous.rows === rows || signature(previous.rows) === key)
            ? previous.index
            : index))
        : index;
      if (range) {
        for (let i = Math.min(anchor, index); i <= Math.max(anchor, index); i++) indices.add(i);
      } else if (indices.has(index)) indices.delete(index);
      else indices.add(index);
      window.dispatchEvent(new CustomEvent(selectionEvent, { detail: id.current }));
      version.current++;
      setSelection(indices.size || mouse ? { list, key, indices, anchor, mouse } : undefined);
    };
    return {
      "data-song-selected": active?.indices.has(index) || undefined,
      onClickCapture: (event: MouseEvent) => {
        if ((event.target as Element).closest("button, input, select, a, textarea")) return;
        const modifier = event.ctrlKey || event.metaKey;
        if (!modifier && !event.shiftKey && !active?.mouse) {
          if (current) clear();
          window.dispatchEvent(new CustomEvent(selectionEvent, { detail: id.current }));
          lastClicked.current = { list, rows, index };
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        select(event.shiftKey, modifier || !!active?.mouse, !!active?.mouse);
      },
      onDoubleClickCapture: (event: MouseEvent) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || active?.mouse)
          event.stopPropagation();
      },
      onContextMenuCapture: (event: MouseEvent) => {
        if (!onMenu || (event.target as Element).closest("button, input, select, a, textarea"))
          return;
        event.stopPropagation();
        const key = signature(rows);
        const opened = version.current;
        const isCurrent = () =>
          alive.current &&
          version.current === opened &&
          !!latest.current[list] &&
          signature(latest.current[list]) === key;
        onMenu(event, row.track, {
          ...source,
          rows: active?.indices.has(index) ? rows.filter((_, i) => active.indices.has(i)) : [],
          isCurrent,
          clear: () => {
            if (isCurrent()) clear();
          },
          enter: () => {
            if (isCurrent()) select(false, false, true);
          },
        });
      },
    };
  };
}

export const songRows = (tracks: readonly FileItem[]): SongRow[] =>
  tracks.map((track, index) => ({ track, index }));
