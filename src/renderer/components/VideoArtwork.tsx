import { createContext, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { IoExpand, IoContract, IoVideocam } from "react-icons/io5";
import type { PlaybackTransport } from "../../hooks/playbackTransport";
import { colors } from "../theme/colors";

/** Identifies video tracks on static library artwork, including placeholder covers. */
export function VideoBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      role="img"
      aria-label="Music video"
      title="Music video"
      style={{
        position: "absolute",
        right: compact ? 2 : 6,
        bottom: compact ? 2 : 6,
        display: "grid",
        placeItems: "center",
        padding: compact ? "1px 3px" : "3px 5px",
        borderRadius: compact ? 3 : 5,
        background: colors.overlay80,
        color: colors.textPrimary,
        pointerEvents: "none",
      }}
    >
      <IoVideocam aria-hidden size={compact ? 12 : 16} />
    </span>
  );
}

type VideoState = {
  path?: string;
  element: RefObject<HTMLMediaElement | null>;
  transport: PlaybackTransport;
  expanded?: boolean;
  expand: () => void;
};
export const VideoContext = createContext<VideoState | null>(null);

// Mirror the active transport slot. Neither opening details nor switching windows
// starts another decoder or changes the playback position.
export function VideoArtwork({ path, full = false }: { path?: string; full?: boolean }) {
  const source = useContext(VideoContext);
  const label = source?.expanded ? "Exit fullscreen" : "Fullscreen video";
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const active = !!source?.path && source.path === path;
  useEffect(() => {
    const surface = canvas.current;
    if (!active || !source || !surface) return;
    const context = surface.getContext("2d");
    if (!context) return;
    let pending = 0;
    let video: HTMLVideoElement | undefined;
    function refresh() {
      video?.cancelVideoFrameCallback(pending);
      video =
        source?.element.current instanceof HTMLVideoElement ? source.element.current : undefined;
      if (!video || !video.videoWidth || video.readyState < 2) {
        setReady(false);
        return;
      }
      const draw = () => {
        if (!video || !context || !surface || !video.videoWidth) return;
        const scale = Math.min(
          1,
          Math.max(1, surface.clientWidth * window.devicePixelRatio) / video.videoWidth,
          Math.max(1, surface.clientHeight * window.devicePixelRatio) / video.videoHeight,
        );
        const width = Math.max(1, Math.round(video.videoWidth * scale)),
          height = Math.max(1, Math.round(video.videoHeight * scale));
        if (surface.width !== width || surface.height !== height) {
          surface.width = width;
          surface.height = height;
        }
        context.drawImage(video, 0, 0, width, height);
        setReady(true);
        pending = video.requestVideoFrameCallback(draw);
      };
      draw();
    }
    const events = [
      "loadedmetadata",
      "loadeddata",
      "playing",
      "seeked",
      "emptied",
      "loadstart",
      "resize",
    ];
    events.forEach((name) => source.transport.events.addEventListener(name, refresh));
    window.addEventListener("resize", refresh);
    refresh();
    return () => {
      video?.cancelVideoFrameCallback(pending);
      events.forEach((name) => source.transport.events.removeEventListener(name, refresh));
      window.removeEventListener("resize", refresh);
    };
  }, [active, source, path]);
  if (!active || !source) return null;
  return (
    <>
      <canvas
        ref={canvas}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => {
          event.stopPropagation();
          source.expand();
        }}
        aria-hidden
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "contain",
          background: colors.bgBase,
          opacity: ready ? 1 : 0,
          pointerEvents: ready ? "auto" : "none",
        }}
      />
      {(ready || source.expanded) && !full && (
        <button
          type="button"
          aria-label={label}
          title={label}
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (e.detail < 2) source.expand();
          }}
          style={{
            position: "absolute",
            bottom: 3,
            right: 3,
            zIndex: 2,
            display: "grid",
            placeItems: "center",
            width: 24,
            height: 24,
            border: 0,
            borderRadius: 5,
            background: colors.overlay70,
            color: colors.textPrimary,
            fontSize: 16,
            cursor: "pointer",
          }}
        >
          {source.expanded ? <IoContract /> : <IoExpand />}
        </button>
      )}
    </>
  );
}
