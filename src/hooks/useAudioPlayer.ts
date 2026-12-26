import { useCallback, useRef, useState, useEffect, useLayoutEffect } from "react";

import { UserConfig } from "../renderer/types";
import { PlaybackTransport } from "./playbackTransport";

const SEEK_AMOUNT = 5;

export function useAudioPlayer(config: UserConfig | null, setConfig: (config: UserConfig) => void) {
  const audioRef = useRef<HTMLMediaElement | null>(null);
  const primaryAudioRef = useRef<HTMLMediaElement | null>(null);
  const [transport] = useState(() => new PlaybackTransport(audioRef));
  const playRequest = useRef(0);
  const bindAudio = useCallback(
    (element: HTMLMediaElement | null) => {
      primaryAudioRef.current = element;
      if (element) transport.bind(element);
      else {
        transport.dispose();
        audioRef.current = null;
      }
    },
    [transport],
  );

  const [isPlaying, setIsPlaying] = useState(false);

  // The playback position isn't kept here (see useAudioTime): updating it ~4 times a second
  // would re-render the whole app.

  const [duration, setDuration] = useState(0);

  // play() rejects with an AbortError when a newer src interrupts it (harmless). Any other
  // rejection means nothing is playing; load failures are reported via the element's error event.
  const startPlayback = () => {
    if (!audioRef.current) return;
    const request = ++playRequest.current;
    setIsPlaying(true);
    transport.play(config?.gaplessPlayback === true).catch((error) => {
      if (playRequest.current === request && error?.name !== "AbortError") setIsPlaying(false);
    });
  };

  const pausePlayback = () => {
    playRequest.current++;
    transport.pause();
    setIsPlaying(false);
  };

  const togglePlay = () => {
    if (!audioRef.current) return;

    if (isPlaying) {
      pausePlayback();
    } else {
      startPlayback();
    }
  };

  const togglePlayFromSpace = () => {
    if (isPlaying && config?.pauseFadeMs)
      transport.pauseWithFade(config.pauseFadeMs, pausePlayback);
    else togglePlay();
  };

  const handleSeek = (time: number) => {
    if (!audioRef.current) return;

    transport.seek(time);
  };

  const seekForward = () => {
    if (!audioRef.current) return;

    handleSeek(Math.min(transport.duration || 0, transport.time + SEEK_AMOUNT));
  };

  const seekBackward = () => {
    if (!audioRef.current) return;

    handleSeek(Math.max(0, transport.time - SEEK_AMOUNT));
  };

  const handleLoadedMetadata = useCallback(() => {
    if (!audioRef.current) return;

    const audioDuration = transport.duration;

    if (isFinite(audioDuration) && audioDuration > 0) {
      setDuration(audioDuration);
    }
  }, [transport]);

  // While the volume slider moves: change what you hear, without saving anything.
  const previewVolume = (newVolume: number) => {
    transport.setVolume(newVolume);
  };

  // When the slider is released: save the volume (one config write per adjustment).
  const commitVolume = async (newVolume: number) => {
    previewVolume(newVolume);
    if (config && config.volume !== newVolume) {
      const newConfig = await window.api.updateConfig({ volume: newVolume });
      setConfig(newConfig);
    }
  };

  const savedVolume = config?.volume;
  const normalizeVolume = config?.normalizeVolume === true;
  useLayoutEffect(
    () => transport.setNormalizeVolume(normalizeVolume),
    [normalizeVolume, transport],
  );
  useEffect(() => {
    if (savedVolume !== undefined) transport.setVolume(savedVolume);
  }, [savedVolume, transport]);

  useEffect(() => {
    const paused = () => setIsPlaying(false);
    transport.events.addEventListener("pause", paused);
    transport.events.addEventListener("loadedmetadata", handleLoadedMetadata);
    return () => {
      transport.events.removeEventListener("pause", paused);
      transport.events.removeEventListener("loadedmetadata", handleLoadedMetadata);
    };
  }, [handleLoadedMetadata, transport]);

  return {
    audioRef,
    primaryAudioRef,
    bindAudio,
    transport,

    isPlaying,
    duration,

    setDuration,
    setIsPlaying,

    startPlayback,
    pausePlayback,
    togglePlay,
    togglePlayFromSpace,

    handleSeek,
    seekForward,
    seekBackward,

    handleLoadedMetadata,
    previewVolume,
    commitVolume,
  };
}
