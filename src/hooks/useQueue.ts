import { useCallback, useRef, useState, type SetStateAction } from "react";

import { FileItem } from "../renderer/types";
import { shuffleArray } from "../utils/array";
import { RepeatMode, REPEAT_MODES } from "../types/queue";
import { UNDO_DURATION_MS } from "../types/undo";

/** A queue reordered by hand: the mode the user was in before ("normal" or "shuffle"). */
export type CustomOrder = "normal" | "shuffle" | null;

export function useQueue(currentTrack: FileItem | null, libraryTracks: FileItem[] = []) {
  const [queue, writeQueue] = useState<FileItem[]>([]);

  const [currentIndex, setCurrentIndex] = useState(-1);

  const [repeatMode, setRepeatMode] = useState<RepeatMode>("none");

  const [isShuffle, setIsShuffle] = useState(false);

  const [shuffledQueue, writeShuffledQueue] = useState<FileItem[]>([]);

  // The queue has three orders: normal (`queue`, never reordered by hand), shuffled and custom.
  // Shuffled and custom both live in `shuffledQueue` (`isShuffle` = that list is playing), so
  // removing and inserting songs keeps working on both lists. Reordering by hand turns the
  // shuffled list (or a copy of the normal one) into the custom order; the shuffle button then
  // goes back to the normal order.
  const [customOrder, setCustomOrder] = useState<CustomOrder>(null);

  const activeQueue = isShuffle ? shuffledQueue : queue;
  const isCustomOrder = customOrder !== null;

  const revision = useRef(0);
  const playback = useRef({ currentIndex, currentTrack, libraryTracks });
  playback.current = { currentIndex, currentTrack, libraryTracks };

  const setQueue = useCallback((next: SetStateAction<FileItem[]>) => {
    revision.current++;
    writeQueue(next);
  }, []);

  const setShuffledQueue = useCallback((next: SetStateAction<FileItem[]>) => {
    revision.current++;
    writeShuffledQueue(next);
  }, []);

  const refreshQueueTracks = useCallback((refresh: (track: FileItem) => FileItem) => {
    writeQueue((previous) => previous.map(refresh));
    writeShuffledQueue((previous) => previous.map(refresh));
  }, []);

  const rememberRemoval = (remainingIndices: number[]) => {
    const expected = ++revision.current;
    const expiresAt = Date.now() + UNDO_DURATION_MS;
    return {
      expiresAt,
      restore: () => {
        if (revision.current !== expected || Date.now() >= expiresAt) return false;
        revision.current++;
        const latest = playback.current;
        const byPath = new Map(latest.libraryTracks.map((track) => [track.path, track]));
        const byId = new Map(latest.libraryTracks.map((track) => [track.hash, track]));
        const refresh = (track: FileItem) =>
          byPath.get(track.path) ?? (track.hash ? byId.get(track.hash) : undefined) ?? track;
        writeQueue(queue.map(refresh));
        writeShuffledQueue(shuffledQueue.map(refresh));
        setIsShuffle(isShuffle);
        setCustomOrder(customOrder);
        setCurrentIndex(latest.currentTrack ? (remainingIndices[latest.currentIndex] ?? -1) : -1);
        return true;
      },
    };
  };

  // A new queue (a list played, shuffle play, queue cleared) drops the custom order and goes back
  // to the mode the user was in before. Returns whether that mode is shuffle.
  const resetCustomOrder = (): boolean => {
    if (customOrder === null) return isShuffle;
    const shuffle = customOrder === "shuffle";
    setCustomOrder(null);
    setIsShuffle(shuffle);
    return shuffle;
  };

  // Moves the row at `from` to `to` in the visible queue, which becomes the custom order. The
  // playing song stays the current one wherever it ends up.
  const moveInQueue = (from: number, to: number) => {
    const length = activeQueue.length;
    if (from === to || from < 0 || to < 0 || from >= length || to >= length) return;

    const reordered = [...activeQueue];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    setShuffledQueue(reordered);
    if (!isCustomOrder) setCustomOrder(isShuffle ? "shuffle" : "normal");
    setIsShuffle(true);

    if (currentIndex === from) setCurrentIndex(to);
    else if (from < currentIndex && to >= currentIndex) setCurrentIndex(currentIndex - 1);
    else if (from > currentIndex && to <= currentIndex) setCurrentIndex(currentIndex + 1);
  };

  const handleShuffleToggle = () => {
    revision.current++;
    // From a custom order, the button goes back to the normal order.
    if (isCustomOrder) {
      setCustomOrder(null);
      setIsShuffle(false);
      if (currentTrack) setCurrentIndex(queue.findIndex((t) => t.path === currentTrack.path));
      return;
    }
    if (!currentTrack) {
      setIsShuffle((prev) => !prev);
      return;
    }
    if (!isShuffle) {
      // Remove current track from queue before shuffling, Shuffle remaining tracks, Put current track first
      const remainingTracks = queue.filter((t) => t.path !== currentTrack.path);
      const shuffledRemaining = shuffleArray(remainingTracks);
      const newShuffled = [currentTrack, ...shuffledRemaining];
      setShuffledQueue(newShuffled);
      setCurrentIndex(0);
    } else {
      // Restore original queue position
      const originalIdx = queue.findIndex((t) => t.path === currentTrack.path);
      setCurrentIndex(originalIdx);
    }
    setIsShuffle((prev) => !prev);
  };

  const handleRepeatToggle = () => {
    const currentIndex = REPEAT_MODES.indexOf(repeatMode);
    const nextMode = REPEAT_MODES[(currentIndex + 1) % REPEAT_MODES.length];
    setRepeatMode(nextMode);
  };

  const appendToQueue = (tracks: FileItem[]) => {
    if (!tracks.length) return;
    setQueue((previous) => [...previous, ...tracks]);
    if (isShuffle) setShuffledQueue((previous) => [...previous, ...tracks]);
  };

  const moveQueueEntries = (indices: number[], toEnd: boolean) => {
    const selected = new Set(indices.filter((i) => i !== currentIndex && !!activeQueue[i]));
    if (!selected.size) return;
    const rows = activeQueue.map((track, index) => ({ track, index }));
    const moving = rows.filter(({ index }) => selected.has(index));
    const remaining = rows.filter(({ index }) => !selected.has(index));
    const at = toEnd
      ? remaining.length
      : remaining.findIndex(({ index }) => index === currentIndex) + 1;
    remaining.splice(at, 0, ...moving);
    if (remaining.every(({ index }, i) => index === i)) return;
    setShuffledQueue(remaining.map(({ track }) => track));
    setCurrentIndex(remaining.findIndex(({ index }) => index === currentIndex));
    if (!isCustomOrder) setCustomOrder(isShuffle ? "shuffle" : "normal");
    setIsShuffle(true);
  };

  const removeQueueEntries = (indices: number[], allowCurrent: boolean, singleRow = false) => {
    const selected = new Set(
      indices.filter((i) => !!activeQueue[i] && (allowCurrent || i !== currentIndex)),
    );
    if (!selected.size) return;
    const occurrences = new Map<string, { count: number; selected: Set<number> }>();
    const remaining = activeQueue.flatMap((track, index) => {
      const entry = occurrences.get(track.path) ?? { count: 0, selected: new Set<number>() };
      if (selected.has(index)) entry.selected.add(entry.count);
      entry.count++;
      occurrences.set(track.path, entry);
      return selected.has(index) ? [] : [{ track, index }];
    });
    const inactive = isShuffle ? queue : shuffledQueue;
    const byPath = new Map<string, number[]>();
    inactive.forEach(({ path }, index) => {
      const positions = byPath.get(path) ?? [];
      positions.push(index);
      byPath.set(path, positions);
    });
    const removedInactive = new Set<number>();
    for (const [path, { selected }] of occurrences) {
      const positions = byPath.get(path);
      if (!positions?.length) continue;
      for (const occurrence of selected) {
        // A single-row removal historically removes the last matching inactive copy if that
        // order has fewer copies (for example after toggling shuffle).
        const index =
          positions[singleRow ? Math.min(occurrence, positions.length - 1) : occurrence];
        if (index !== undefined) removedInactive.add(index);
      }
    }
    const inactiveNext = inactive.filter((_, index) => !removedInactive.has(index));
    const next = remaining.map(({ track }) => track);
    writeQueue(isShuffle ? inactiveNext : next);
    writeShuffledQueue(isShuffle ? next : inactiveNext);
    const removedCurrent = selected.has(currentIndex);
    const nextIndex =
      currentIndex < 0
        ? -1
        : removedCurrent
          ? Math.min(
              remaining.filter(({ index }) => index < currentIndex).length,
              remaining.length - 1,
            )
          : remaining.findIndex(({ index }) => index === currentIndex);
    setCurrentIndex(nextIndex);
    return {
      removedCurrent,
      index: nextIndex,
      track: next[nextIndex],
      count: selected.size,
      undo: rememberRemoval(remaining.map(({ index }) => index)),
    };
  };

  const removeFromQueue = (index: number) => removeQueueEntries([index], true, true);

  const clearQueue = () => {
    const kept = currentTrack ? [currentTrack] : [];
    const keptIndex =
      currentTrack && activeQueue[currentIndex]?.path === currentTrack.path ? currentIndex : -1;
    const count = Math.max(
      activeQueue.length - Number(keptIndex >= 0),
      queue.length - kept.length,
      shuffledQueue.length - kept.length,
    );
    if (count === 0 && !isCustomOrder && activeQueue.length === kept.length) return;
    writeQueue(kept);
    writeShuffledQueue(kept);
    setCurrentIndex(kept.length ? 0 : -1);
    resetCustomOrder();
    if (count > 0) return { count, undo: rememberRemoval(kept.length ? [keptIndex] : []) };
    revision.current++;
  };

  return {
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
    refreshQueueTracks,

    activeQueue,

    customOrder,
    setCustomOrder,
    isCustomOrder,
    resetCustomOrder,

    moveInQueue,
    removeFromQueue,
    appendToQueue,
    moveQueueEntries,
    removeQueueEntries,
    clearQueue,
    handleShuffleToggle,
    handleRepeatToggle,
  };
}
