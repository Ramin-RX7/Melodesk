import { RefObject, useEffect, useState } from "react";
import type { PlaybackTransport } from "./playbackTransport";

// Current playback position of the <audio> element. Kept out of App state on purpose: it changes
// about 4 times a second, so only the component that displays it (the playback bar) re-renders.
export function useAudioTime(
  audioRef: RefObject<HTMLMediaElement | null> | undefined,
  transport?: PlaybackTransport,
): number {
  const [time, setTime] = useState(0);

  useEffect(() => {
    const audio = transport?.events ?? audioRef?.current;
    if (!audio) return;
    const update = () => setTime(transport?.time ?? (audioRef?.current?.currentTime || 0));
    const events = ["timeupdate", "seeked", "loadedmetadata", "emptied"];
    events.forEach((e) => audio.addEventListener(e, update));
    update();
    return () => events.forEach((e) => audio.removeEventListener(e, update));
  }, [audioRef, transport]);

  return time;
}
