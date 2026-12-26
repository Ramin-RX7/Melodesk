import { useEffect, useRef } from "react";
import type { PlaybackTransport } from "../../hooks/playbackTransport";
import { useAudioTime } from "../../hooks/useAudioTime";
import { activeLyricTime, type TimedLyric } from "../../utils/syncedLyrics";
import { colors } from "../theme/colors";

export type LyricsPlayback = { transport: PlaybackTransport; seek: (time: number) => void };

export function TimedLyrics({
  lines,
  playback,
  follow = true,
}: {
  lines: TimedLyric[];
  follow?: boolean;
  playback?: LyricsPlayback;
}) {
  const time = useAudioTime(undefined, playback?.transport);
  const active = playback ? activeLyricTime(lines, time * 1000) : undefined;
  const activeRow = useRef<HTMLLIElement>(null);
  const firstActive = lines.findIndex(({ atMs, text }) => atMs === active && !!text);

  useEffect(() => {
    if (follow && active !== undefined) activeRow.current?.scrollIntoView?.({ block: "nearest" });
  }, [active, lines, follow]);

  return (
    <ol
      aria-label="Synced lyrics lines"
      style={{ listStyle: "none", padding: 0, maxHeight: "42vh", overflowY: "auto" }}
    >
      {lines.map(({ atMs, text }, index) => {
        if (!text) return null;
        const current = atMs === active;
        const seconds = atMs / 1000;
        return (
          <li key={index} ref={index === firstActive ? activeRow : undefined}>
            {playback ? (
              <button
                type="button"
                dir="auto"
                aria-current={current || undefined}
                onClick={() => {
                  const duration = playback.transport.duration;
                  playback.seek(duration > 0 ? Math.min(seconds, duration) : seconds);
                }}
                style={{
                  width: "100%",
                  textAlign: "start",
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  lineHeight: 1.65,
                  padding: "8px",
                  border: "none",
                  borderRadius: "6px",
                  background: current ? colors.bgControl : "transparent",
                  color: current ? colors.textPrimary : colors.textSecondary,
                  fontWeight: current ? "bold" : "normal",
                  cursor: "pointer",
                }}
              >
                {text}
              </button>
            ) : (
              <div
                dir="auto"
                style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: "8px" }}
              >
                {text}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
