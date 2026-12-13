import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { AppNotification, FileItem, UserConfig } from "../renderer/types";
import { shuffleArray } from "../utils/array";
import { replayGainFactor } from "../utils/replayGain";
import { useAudioPlayer } from "./useAudioPlayer";
import { useQueue } from "./useQueue";
import { useTrackVolumeAnalysis } from "./useTrackVolumeAnalysis";
import type { UndoAction } from "./useToasts";

type Props = {
  config: UserConfig | null;
  queueState: ReturnType<typeof useQueue>;
  audioState: ReturnType<typeof useAudioPlayer>;

  currentTrack: FileItem | null;
  setCurrentTrack: (track: FileItem | null) => void;
  notify: (notification: AppNotification, undo?: UndoAction) => void;
};

export function usePlaybackController({
  config,
  queueState,
  audioState,
  currentTrack,
  setCurrentTrack,
  notify,
}: Props) {
  const {
    queue,
    setQueue,
    currentIndex,
    setCurrentIndex,
    isShuffle,
    shuffledQueue,
    setShuffledQueue,
    activeQueue,
    setIsShuffle,
    removeFromQueue,
    removeQueueEntries,
    clearQueue,
    resetCustomOrder,
    repeatMode,
  } = queueState;
  const {
    audioRef,
    transport,
    isPlaying,
    setDuration,
    setIsPlaying,
    startPlayback,
    pausePlayback,
    togglePlay: toggleAudio,
    togglePlayFromSpace: toggleAudioFromSpace,
  } = audioState;
  const [trackOccurrence, setTrackOccurrence] = useState(0);
  const [analyzingVolume, setAnalyzingVolume] = useState(false);
  const volume = useTrackVolumeAnalysis();
  const { prepareBackground } = volume;
  const normalizeVolume = config?.normalizeVolume === true;
  const latestStart = useRef(startPlayback);
  latestStart.current = startPlayback;
  const startedPath = useRef<string | null>(null);
  const selectionVersion = useRef(0);
  const pendingStart = useRef<{
    controller: AbortController;
    timer: ReturnType<typeof setTimeout>;
    finish: (gain: number, unavailable?: boolean) => void;
  } | null>(null);

  const cancelStart = () => {
    selectionVersion.current++;
    const request = pendingStart.current;
    if (!request) return;
    pendingStart.current = null;
    clearTimeout(request.timer);
    request.controller.abort();
    setAnalyzingVolume(false);
  };

  useEffect(
    () => () => {
      const request = pendingStart.current;
      pendingStart.current = null;
      if (request) {
        clearTimeout(request.timer);
        request.controller.abort();
      }
    },
    [],
  );

  useLayoutEffect(() => {
    if (!normalizeVolume) pendingStart.current?.finish(1);
  }, [normalizeVolume]);

  const startSelected = (track: FileItem, waitForAnalysis: boolean, resume = false) => {
    cancelStart();
    volume.cancelBackground();
    if (!audioRef.current) return;
    const begin = (gain: number) => {
      if (resume) transport.updateTrackGain(track.path, gain, false);
      else transport.load(track.path, gain);
      startedPath.current = track.path;
      latestStart.current();
    };

    if (
      !waitForAnalysis ||
      !normalizeVolume ||
      track.metadata?.replayGain ||
      volume.cached(track)
    ) {
      begin(volume.factorFor(track));
      return;
    }

    pausePlayback();
    if (!resume) transport.clear();
    setAnalyzingVolume(true);
    const controller = new AbortController();
    const finish = (gain: number, unavailable = false) => {
      if (pendingStart.current?.controller !== controller) return;
      cancelStart();
      if (unavailable) {
        notify({
          level: "info",
          message: "Volume analysis was unavailable. Playing at the usual level.",
        });
      }
      begin(gain);
    };
    const timer = setTimeout(() => finish(1, true), 10_000);
    pendingStart.current = { controller, timer, finish };
    void volume
      .measure(track, controller.signal)
      .then(({ result, unavailable }) => finish(replayGainFactor(result?.gain), unavailable));
  };

  const resumePlayback = () => {
    if (pendingStart.current) return;
    if (currentTrack && !transport.path) {
      startSelected(currentTrack, true);
    } else if (
      currentTrack &&
      startedPath.current !== currentTrack.path &&
      transport.path === currentTrack.path.replace(/\\/g, "/")
    ) {
      startSelected(currentTrack, true, true);
    } else {
      startPlayback();
    }
  };

  const togglePlay = (fromSpace = false) => {
    if (pendingStart.current) {
      cancelStart();
      return;
    }
    if (!isPlaying) {
      resumePlayback();
    } else if (fromSpace) {
      toggleAudioFromSpace();
    } else {
      toggleAudio();
    }
  };

  const playTrack = (
    track: FileItem,
    newQueue?: FileItem[],
    explicitIndex?: number,
    waitForAnalysis = true,
  ) => {
    setCurrentTrack(track);

    if (newQueue) {
      // The list becomes the queue. With shuffle on, the chosen song plays first and the rest
      // of the list (songs before and after it) follows in random order.
      setQueue(newQueue);
      const shuffle = resetCustomOrder();
      const index = explicitIndex ?? newQueue.findIndex((t) => t.path === track.path);
      if (shuffle) {
        const rest = newQueue.filter((_, i) => i !== index);
        setShuffledQueue([track, ...shuffleArray(rest)]);
        setCurrentIndex(0);
      } else {
        setCurrentIndex(index);
      }
    } else if (explicitIndex !== undefined) {
      setCurrentIndex(explicitIndex);
    } else {
      // Just update index in current active queue
      setCurrentIndex(activeQueue.findIndex((t) => t.path === track.path));
    }

    if (track.metadata?.duration) {
      setDuration(track.metadata.duration);
    } else {
      setDuration(0);
    }

    startSelected(track, waitForAnalysis);
  };

  // The loaded song's file was moved or renamed: load it from its new path and carry on from the
  // same position. The play tracker keeps counting it as the same listen (data-relocating).
  const relocateCurrent = (fromPath: string, toPath: string, replayGain = transport.trackGain) => {
    const audio = audioRef.current;
    if (!audio || loadedFilePath() !== fromPath.replace(/\\/g, "/")) return;
    if (transport.relocateBuffer(toPath)) return;
    const position = audio.currentTime;
    const wasPlaying = !audio.paused;
    audio.dataset.relocating = "true";
    transport.load(toPath, replayGain);
    audio.addEventListener(
      "loadedmetadata",
      () => {
        audio.currentTime = position;
        if (wasPlaying) startPlayback();
      },
      { once: true },
    );
  };

  // Path of the file the <audio> element is loading, or null when no song is loaded.
  const loadedFilePath = () => transport.path;

  const displayName = (filePath: string) =>
    currentTrack?.path.replace(/\\/g, "/") === filePath
      ? currentTrack.metadata?.title || currentTrack.name
      : filePath.split("/").pop();

  // Songs skipped in a row because they couldn't be played; reset once a song really plays.
  // Stops the skipping when every song in the queue fails (e.g. with repeat-all on).
  const skippedInARowRef = useRef(0);

  // A song that can't be played (moved/deleted, or damaged/unsupported) stays in the queue but
  // is skipped, with a toast saying why. A missing file also triggers a library rescan. If
  // nothing was meant to be playing (e.g. a restored session's song is gone), only tell the user.
  const handleUnplayable = (filePath: string, missing: boolean, wasPlaying: boolean) => {
    const name = displayName(filePath);
    const reason = missing
      ? "the file wasn't found (moved or deleted?)"
      : "the file couldn't be played (damaged or unsupported format)";
    if (missing) window.api.refreshLibrary();

    const { skipUnplayable, queueLength } = mediaActionsRef.current;
    if (!wasPlaying) {
      notify({ level: "error", message: `Can't play "${name}": ${reason}.` });
      return;
    }
    skippedInARowRef.current++;
    if (skippedInARowRef.current >= queueLength) {
      skippedInARowRef.current = 0;
      notify({
        level: "error",
        message: `Stopped: none of the songs in the queue could be played. Last one: "${name}" — ${reason}.`,
      });
      return;
    }
    notify({ level: "error", message: `Skipped "${name}": ${reason}.` });
    skipUnplayable();
  };

  // The <audio> element failed to load its source.
  const handleAudioError = async () => {
    const filePath = loadedFilePath();
    if (!filePath) return; // src was cleared on purpose
    const wasPlaying = mediaActionsRef.current.isPlaying;
    pausePlayback();
    const missing = !(await window.api.fileExists(filePath));
    if (loadedFilePath() !== filePath) return;
    handleUnplayable(filePath, missing, wasPlaying);
  };

  // Every play attempt (button, keys, media keys, next/previous, repeat) fires the element's
  // "play" event. If the file vanished after it was loaded, Chromium keeps retrying the request
  // without ever firing "error", so check here and stop the element ourselves.
  const handleAudioPlay = async () => {
    setIsPlaying(true);
    const filePath = loadedFilePath();
    if (!filePath || (await window.api.fileExists(filePath))) return;

    const audio = audioRef.current;
    if (!audio || loadedFilePath() !== filePath) return; // another song started meanwhile
    transport.clear();
    setIsPlaying(false);
    handleUnplayable(filePath, true, true);
  };

  // Playback actually started (data is flowing), so the skip streak is over.
  const handleAudioPlaying = () => {
    skippedInARowRef.current = 0;
  };

  const handleShufflePlay = (songs: FileItem[]) => {
    if (songs.length === 0) return;
    const shuffled = shuffleArray([...songs]);
    const firstSong = shuffled[0];

    setQueue(songs); // Original queue
    resetCustomOrder();
    setShuffledQueue(shuffled);
    setCurrentIndex(0);
    setIsShuffle(true);

    setCurrentTrack(firstSong);
    if (firstSong.metadata?.duration) setDuration(firstSong.metadata.duration);
    else setDuration(0);

    startSelected(firstSong, true);
  };

  const nextIndex =
    currentIndex + 1 < activeQueue.length ? currentIndex + 1 : repeatMode === "all" ? 0 : -1;

  const advanceQueue = (waitForAnalysis: boolean) => {
    const track = activeQueue[nextIndex];
    if (track) playTrack(track, undefined, nextIndex, waitForAnalysis);
  };
  const handleNext = () => advanceQueue(true);

  const handlePrevious = () => {
    if (activeQueue.length === 0) return;

    // If more than 3 seconds in, restart track
    if (transport.time > 3) {
      transport.seek(0);
      return;
    }

    let prevIdx = currentIndex - 1;
    if (prevIdx < 0) {
      if (repeatMode === "all") {
        prevIdx = activeQueue.length - 1;
      } else {
        return; // Start of queue
      }
    }
    playTrack(activeQueue[prevIdx], undefined, prevIdx);
  };

  const handleEnded = () => {
    if (repeatMode === "one") {
      if (audioRef.current) {
        if (currentTrack)
          transport.updateTrackGain(currentTrack.path, volume.factorFor(currentTrack), false);
        transport.seek(0);
        startPlayback();
      }
    } else {
      if (!activeQueue[nextIndex]) setIsPlaying(false);
      advanceQueue(false);
    }
  };

  const transitionIndex = repeatMode === "one" ? currentIndex : nextIndex;
  const nextTrack = currentIndex >= 0 ? activeQueue[transitionIndex] : undefined;
  const fadeSeconds =
    repeatMode === "one" || config?.gaplessPlayback ? 0 : (config?.crossfadeSeconds ?? 0);

  useEffect(() => {
    if (normalizeVolume && isPlaying && currentTrack && !analyzingVolume) {
      return prepareBackground(currentTrack, nextTrack, (pcmSize) =>
        transport.canAnalyzeVolume(pcmSize),
      );
    }
  }, [
    normalizeVolume,
    isPlaying,
    currentTrack,
    nextTrack,
    analyzingVolume,
    prepareBackground,
    transport,
  ]);

  // The next occurrence is recalculated from the same queue that Next and Ended use.
  // Refresh it before a browser event can commit an obsolete transition after a queue edit.
  useLayoutEffect(() => {
    if (currentTrack?.metadata?.replayGain)
      transport.updateTrackGain(
        currentTrack.path,
        replayGainFactor(currentTrack.metadata?.replayGain),
      );
    transport.setNext(
      nextTrack && !pendingStart.current && (config?.gaplessPlayback || fadeSeconds)
        ? {
            path: nextTrack.path,
            key: `${trackOccurrence}:${currentIndex}:${transitionIndex}`,
            fadeSeconds,
            replayGain: volume.factorFor(nextTrack),
            advance: () => {
              startedPath.current = nextTrack.path;
              setCurrentIndex(transitionIndex);
              setCurrentTrack(nextTrack);
              setDuration(transport.duration || nextTrack.metadata?.duration || 0);
              setIsPlaying(true);
              setTrackOccurrence((value) => value + 1);
            },
          }
        : undefined,
    );
  });

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      const request = ++selectionVersion.current;
      const file = files[0];
      const item = await window.api.getMetadata(window.api.getPathForFile(file));
      if (request === selectionVersion.current && item?.isMedia) {
        playTrack(item, [item]);
      }
    }
  };

  // OS media controls (Windows media overlay, media keys, lock screen). Registered once; the ref
  // makes them call the latest handlers.
  // Latest handlers/state for callbacks that run later (OS media keys, async error handling).
  const latestActions = () => ({
    startPlayback: resumePlayback,
    pausePlayback: () => {
      cancelStart();
      pausePlayback();
    },
    handleNext,
    skipUnplayable: () => advanceQueue(false),
    handlePrevious,
    handleEnded,
    handleAudioPlay,
    handleAudioPlaying,
    handleAudioError,
    isPlaying,
    queueLength: activeQueue.length,
  });
  const mediaActionsRef = useRef(latestActions());
  mediaActionsRef.current = latestActions();

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    session.setActionHandler("play", () => mediaActionsRef.current.startPlayback());
    session.setActionHandler("pause", () => mediaActionsRef.current.pausePlayback());
    session.setActionHandler("nexttrack", () => mediaActionsRef.current.handleNext());
    session.setActionHandler("previoustrack", () => mediaActionsRef.current.handlePrevious());
  }, [audioRef]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    const session = navigator.mediaSession;
    const syncPosition = () => {
      const duration = transport.duration;
      const hasPosition = Boolean(transport.path) && Number.isFinite(duration) && duration > 0;
      session.playbackState = hasPosition ? (transport.paused ? "paused" : "playing") : "none";
      if (hasPosition) {
        session.setPositionState?.({ duration, position: Math.min(duration, transport.time) });
      } else {
        session.setPositionState?.();
      }
    };
    const events = ["loadedmetadata", "seeked", "playing", "pause", "ended", "emptied"];
    events.forEach((event) => transport.events.addEventListener(event, syncPosition));
    return () =>
      events.forEach((event) => transport.events.removeEventListener(event, syncPosition));
  }, [transport]);

  useEffect(() => {
    const handle = {
      play: () => void mediaActionsRef.current.handleAudioPlay(),
      playing: () => mediaActionsRef.current.handleAudioPlaying(),
      ended: () => mediaActionsRef.current.handleEnded(),
      error: () => void mediaActionsRef.current.handleAudioError(),
    };
    Object.entries(handle).forEach(([event, listener]) =>
      transport.events.addEventListener(event, listener),
    );
    return () =>
      Object.entries(handle).forEach(([event, listener]) =>
        transport.events.removeEventListener(event, listener),
      );
  }, [transport]);

  // Song info shown by the OS: set as soon as the song changes (so it's never stale, even for
  // songs without cover art); the cover is added once it has been read.
  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    if (!currentTrack) {
      navigator.mediaSession.metadata = null;
      return;
    }

    const meta = currentTrack.metadata;
    const info = {
      title: meta?.title || currentTrack.name,
      artist: meta?.artists?.join(", ") || meta?.artist || "Unknown artist",
      album: meta?.album || "",
    };
    navigator.mediaSession.metadata = new MediaMetadata(info);
    if (!meta?.picture) return;

    let active = true;
    fetch(`media://${encodeURIComponent(meta.picture.replace(/\\/g, "/"))}`)
      .then((res) => res.blob())
      .then(
        (blob) =>
          new Promise<string>((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => resolve(reader.result as string);
            reader.readAsDataURL(blob);
          }),
      )
      .then((dataUrl) => {
        if (active) {
          navigator.mediaSession.metadata = new MediaMetadata({
            ...info,
            artwork: [{ src: dataUrl, sizes: "512x512" }],
          });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentTrack]);
  const playNext = (track: FileItem) => {
    if (activeQueue.length === 0) {
      playTrack(track, [track]);
      return;
    }

    const newQueue = [...queue];
    if (isShuffle) {
      const newShuffled = [...shuffledQueue];
      newShuffled.splice(currentIndex + 1, 0, track);
      setShuffledQueue(newShuffled);
      newQueue.push(track);
    } else {
      newQueue.splice(currentIndex + 1, 0, track);
    }
    setQueue(newQueue);
  };

  // Insert a track right after the current one and immediately play it. Used
  // by the global search where clicking a result should jump to it without
  // discarding the existing queue.
  const playNextAndPlay = (track: FileItem) => {
    if (activeQueue.length === 0) {
      playTrack(track, [track]);
      return;
    }

    const insertAt = currentIndex + 1;
    if (isShuffle) {
      const newShuffled = [...shuffledQueue];
      newShuffled.splice(insertAt, 0, track);
      setShuffledQueue(newShuffled);
      setQueue([...queue, track]);
    } else {
      const newQueue = [...queue];
      newQueue.splice(insertAt, 0, track);
      setQueue(newQueue);
    }
    playTrack(track, undefined, insertAt);
  };

  const playNextMultiple = (tracks: FileItem[]) => {
    if (tracks.length === 0) return;
    if (activeQueue.length === 0) {
      playTrack(tracks[0], tracks);
      return;
    }

    const newQueue = [...queue];
    if (isShuffle) {
      const newShuffled = [...shuffledQueue];
      newShuffled.splice(currentIndex + 1, 0, ...tracks);
      setShuffledQueue(newShuffled);
      newQueue.push(...tracks);
    } else {
      newQueue.splice(currentIndex + 1, 0, ...tracks);
    }
    setQueue(newQueue);
  };

  const offerQueueUndo = (
    { count, undo }: NonNullable<ReturnType<typeof clearQueue>>,
    message = `Removed ${count} ${count === 1 ? "song" : "songs"} from queue.`,
  ) => {
    notify(
      { level: "success", message },
      {
        key: "queue",
        expiresAt: undo.expiresAt,
        run: () => {
          if (!undo.restore()) {
            notify({ level: "info", message: "Undo is no longer available for the queue." });
          }
          return true;
        },
      },
    );
  };

  const handleQueueRemoval = (indices: number[], singleRow: boolean) => {
    const allowCurrent = config?.removeCurrentSongBehavior === "play-next";
    if (!allowCurrent && indices.includes(currentIndex) && !singleRow) {
      notify({ level: "info", message: "The currently playing song was kept in the queue." });
    }
    const result = singleRow
      ? allowCurrent || indices[0] !== currentIndex
        ? removeFromQueue(indices[0])
        : undefined
      : removeQueueEntries(indices, allowCurrent);
    if (!result) return;
    offerQueueUndo(result);
    if (!result.removedCurrent) return;
    if (result.track) {
      playTrack(result.track, undefined, result.index, false);
    } else {
      cancelStart();
      setCurrentTrack(null);
      transport.clear();
      setIsPlaying(false);
    }
  };

  const handleClearQueue = () => {
    const result = clearQueue();
    if (result) offerQueueUndo(result, "Cleared queue.");
  };

  return {
    analyzingVolume,
    togglePlay: () => togglePlay(),
    togglePlayFromSpace: () => togglePlay(true),
    playTrack,
    handleShufflePlay,
    handleNext,
    handlePrevious,
    handleEnded,
    handleDrop,
    playNext,
    playNextAndPlay,
    playNextMultiple,
    handleRemoveFromQueue: (index: number) => handleQueueRemoval([index], true),
    handleRemoveQueueEntries: (indices: number[]) => handleQueueRemoval(indices, false),
    handleClearQueue,
    handleAudioError,
    handleAudioPlay,
    handleAudioPlaying,
    relocateCurrent,
  };
}
