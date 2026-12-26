import { VideoArtwork } from "./VideoArtwork";
import React from "react";
import { useAudioTime } from "../../hooks/useAudioTime";
import type { PlaybackTransport } from "../../hooks/playbackTransport";
import { FileItem } from "../types";
import { colors } from "../theme/colors";
import {
  IoPlay,
  IoPause,
  IoPlaySkipBack,
  IoPlaySkipForward,
  IoShuffle,
  IoSwapVertical,
  IoRepeat,
  IoList,
  IoDocumentTextOutline,
  IoHeart,
  IoHeartOutline,
  IoMusicalNote,
  IoVolumeHigh,
  IoVolumeMedium,
  IoVolumeLow,
  IoVolumeMute,
} from "react-icons/io5";

interface PlaybackBarProps {
  hidden?: boolean;
  isPlaying: boolean;
  analyzingVolume?: boolean;
  onTogglePlay: () => void;
  currentTrack?: FileItem;
  /** The player's <audio> element; the bar reads the playback position from it. */
  audioRef: React.RefObject<HTMLMediaElement | null>;
  transport?: PlaybackTransport;
  duration: number;
  onSeek: (time: number) => void;
  onShowDetails: () => void;
  onShowLyrics: () => void;
  isFavorite: boolean;
  onToggleFavorite?: () => void;
  onNext: () => void;
  onPrevious: () => void;
  isShuffle: boolean;
  /** The user reordered the queue by hand (shown on the shuffle button). */
  isCustomOrder?: boolean;
  onToggleShuffle: () => void;
  repeatMode: "none" | "one" | "all";
  onToggleRepeat: () => void;
  onShowQueue: () => void;
  volume: number;
  /** Live, while the slider moves. */
  onVolumeChange: (volume: number) => void;
  /** When the user lets go of the slider: saves the volume. */
  onVolumeCommit: (volume: number) => void;
  themeColor: string;
  onContextMenu?: (e: React.MouseEvent, song: FileItem) => void;
}

export const PLAYBACK_BAR_HEIGHT = 100;
export const PLAYBACK_FADE_MS = 150;

export const PlaybackBar: React.FC<PlaybackBarProps> = ({
  hidden = false,
  isPlaying,
  analyzingVolume,
  onTogglePlay,
  currentTrack,
  audioRef,
  transport,
  duration,
  onSeek,
  onShowDetails,
  onShowLyrics,
  isFavorite,
  onToggleFavorite,
  onNext,
  onPrevious,
  isShuffle,
  isCustomOrder,
  onToggleShuffle,
  repeatMode,
  onToggleRepeat,
  onShowQueue,
  volume,
  onVolumeChange,
  onVolumeCommit,
  themeColor,
  onContextMenu,
}) => {
  const favoriteLabel = isFavorite ? "Remove from Favorites" : "Add to Favorites";
  const currentTime = useAudioTime(audioRef, transport);
  const [localTime, setLocalTime] = React.useState(currentTime);
  const isDragging = React.useRef(false);

  // Sync localTime with currentTime from audio only when not dragging
  React.useEffect(() => {
    if (!isDragging.current) {
      setLocalTime(currentTime);
    }
  }, [currentTime]);

  // The slider moves (and the volume changes) live while dragging; the saved value follows.
  const [localVolume, setLocalVolume] = React.useState(volume);
  React.useEffect(() => setLocalVolume(volume), [volume]);

  const formatTime = (seconds: number) => {
    if (typeof seconds !== "number" || isNaN(seconds) || seconds === Infinity || seconds < 0)
      return "0:00";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);

    if (hrs > 0) {
      return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
    }
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };

  const buttonStyle: React.CSSProperties = {
    background: "none",
    border: "none",
    color: colors.textPrimary,
    fontSize: "18px",
    cursor: "pointer",
    padding: "8px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    transition: "opacity 0.2s",
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    if (currentTrack && onContextMenu) {
      onContextMenu(e, currentTrack);
    }
  };

  const getDisplayText = () => {
    if (!currentTrack) return { title: "No track selected", artist: "" };
    const { title, artists } = currentTrack.metadata || {};
    return {
      title: title || currentTrack.name,
      artists: (Array.isArray(artists) ? artists.join(", ") : artists) || "Unknown Artist",
    };
  };

  const { title, artists } = getDisplayText();

  return (
    <div
      style={{
        position: "fixed",
        bottom: 0,
        left: 0,
        right: 0,
        height: PLAYBACK_BAR_HEIGHT,
        backgroundColor: colors.bgInput,
        borderTop: `1px solid ${colors.borderSubtle}`,
        display: "grid",
        gridTemplateColumns: `${PLAYBACK_BAR_HEIGHT}px minmax(0, 1fr)`,
        gridTemplateRows: "auto minmax(0, 1fr)",
        columnGap: "12px",
        paddingRight: "20px",
        color: colors.textPrimary,
        zIndex: 1000,
        opacity: hidden ? 0 : 1,
        visibility: hidden ? "hidden" : "visible",
        pointerEvents: hidden ? "none" : undefined,
        transition: hidden
          ? `opacity ${PLAYBACK_FADE_MS}ms ease-out, visibility 0s linear ${PLAYBACK_FADE_MS}ms`
          : "none",
      }}
    >
      <div
        onClick={onShowDetails}
        onContextMenu={handleContextMenu}
        style={{
          position: "relative",
          gridColumn: 1,
          gridRow: "1 / 3",
          width: "100%",
          height: "100%",
          backgroundColor: colors.bgControl,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
          cursor: "pointer",
        }}
      >
        {currentTrack?.metadata?.picture ? (
          <img
            src={`media://${encodeURIComponent(currentTrack.metadata.picture)}`}
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          <IoMusicalNote style={{ fontSize: "24px", color: colors.textIcon }} />
        )}
        <VideoArtwork path={currentTrack?.path} />
      </div>
      {/* Progress Bar Section */}
      <div
        style={{
          minWidth: 0,
          display: "flex",
          alignItems: "center",
          gap: "10px",
          padding: "10px 0 5px",
        }}
      >
        <span
          style={{
            fontSize: "11px",
            color: colors.textDim,
            minWidth: "32px",
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {formatTime(localTime)}
        </span>
        <input
          type="range"
          aria-label="Seek"
          min={0}
          max={isFinite(duration) && duration > 0 ? duration : 100}
          step={0.1}
          value={localTime}
          onMouseDown={() => {
            isDragging.current = true;
          }}
          onMouseUp={(e) => {
            if (isDragging.current) {
              isDragging.current = false;
              const val = Number((e.target as HTMLInputElement).value);
              onSeek(val);
            }
          }}
          onTouchStart={() => {
            isDragging.current = true;
          }}
          onTouchEnd={(e) => {
            if (isDragging.current) {
              isDragging.current = false;
              const val = Number((e.target as HTMLInputElement).value);
              onSeek(val);
            }
          }}
          onInput={(e) => {
            setLocalTime(Number((e.target as HTMLInputElement).value));
          }}
          onChange={(e) => {
            // Only trigger onSeek if we weren't dragging (i.e., it's a click)
            // If dragging, onMouseUp handles it.
            if (!isDragging.current) {
              const val = Number((e.target as HTMLInputElement).value);
              setLocalTime(val);
              onSeek(val);
            }
          }}
          style={{
            flex: 1,
            minWidth: 0,
            cursor: "pointer",
            accentColor: themeColor,
            height: "4px",
          }}
        />
        <span style={{ fontSize: "11px", color: colors.textDim, width: "45px" }}>
          {formatTime(duration)}
        </span>
      </div>

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          minWidth: 0,
          minHeight: 0,
        }}
      >
        {/* Track Info (Play Now) */}
        <div
          onContextMenu={handleContextMenu}
          style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: "12px" }}
        >
          <div style={{ minWidth: 0 }}>
            {/* <div style={{ fontSize: "11px", color: "#888", marginBottom: "2px", display: "flex", alignItems: "center", gap: "4px" }}>
              Play Now
              <button
                onClick={onShowQueue}
                style={{ background: "none", border: "none", color: themeColor, fontSize: "14px", cursor: "pointer", padding: "0 4px", display: "flex", alignItems: "center" }}
                title="Go to Queue"
              >
                <IoList />
              </button>
            </div> */}
            <div
              onClick={onShowDetails}
              style={{
                fontSize: "14px",
                fontWeight: "bold",
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
                cursor: "pointer",
              }}
            >
              {title}
            </div>
            {currentTrack && (
              <div
                onClick={onShowDetails}
                style={{
                  fontSize: "12px",
                  color: colors.textMuted,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  cursor: "pointer",
                }}
              >
                {analyzingVolume ? <span role="status">Analyzing volume…</span> : artists}
              </div>
            )}
          </div>
        </div>

        {/* Controls */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "15px",
            flex: 1,
            justifyContent: "center",
          }}
        >
          <button
            style={{
              ...buttonStyle,
              color: isShuffle ? themeColor : colors.textPrimary,
              position: "relative",
            }}
            onClick={onToggleShuffle}
            title={isCustomOrder ? "Custom order (click for the normal order)" : "Shuffle"}
          >
            <IoShuffle />
            {isCustomOrder && (
              <IoSwapVertical
                aria-label="Custom queue order"
                style={{
                  position: "absolute",
                  fontSize: "10px",
                  top: "0",
                  right: "-4px",
                  color: themeColor,
                }}
              />
            )}
          </button>
          <button style={buttonStyle} onClick={onPrevious} title="Previous">
            <IoPlaySkipBack />
          </button>
          <button
            style={{
              ...buttonStyle,
              fontSize: "32px",
              backgroundColor: colors.textPrimary,
              color: colors.bgBlack,
              borderRadius: "50%",
              padding: "6px",
            }}
            onClick={onTogglePlay}
            title={analyzingVolume ? "Cancel volume analysis" : isPlaying ? "Pause" : "Play"}
          >
            {isPlaying || analyzingVolume ? <IoPause /> : <IoPlay />}
          </button>
          <button style={buttonStyle} onClick={onNext} title="Next">
            <IoPlaySkipForward />
          </button>
          <button
            style={{
              ...buttonStyle,
              color: repeatMode !== "none" ? themeColor : colors.textPrimary,
              position: "relative",
            }}
            onClick={onToggleRepeat}
            title={`Repeat: ${repeatMode}`}
          >
            <IoRepeat />
            {repeatMode === "one" && (
              <span
                style={{
                  position: "absolute",
                  fontSize: "10px",
                  top: "50%",
                  left: "50%",
                  transform: "translate(-50%, -50%)",
                  fontWeight: "bold",
                }}
              >
                1
              </span>
            )}
          </button>
        </div>

        {/* Extra Actions */}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            justifyContent: "flex-end",
            gap: "15px",
            alignItems: "center",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              width: "clamp(70px, 13vw, 150px)",
              minWidth: 0,
            }}
          >
            <span
              style={{
                color: colors.textDim,
                fontSize: "18px",
                display: "flex",
                alignItems: "center",
              }}
            >
              {localVolume === 0 ? (
                <IoVolumeMute />
              ) : localVolume < 0.3 ? (
                <IoVolumeLow />
              ) : localVolume < 0.7 ? (
                <IoVolumeMedium />
              ) : (
                <IoVolumeHigh />
              )}
            </span>
            <input
              type="range"
              aria-label="Volume"
              min={0}
              max={1}
              step={0.01}
              value={localVolume}
              onChange={(e) => {
                const value = Number(e.target.value);
                setLocalVolume(value);
                onVolumeChange(value);
              }}
              onPointerUp={(e) => onVolumeCommit(Number(e.currentTarget.value))}
              onKeyUp={(e) => onVolumeCommit(Number(e.currentTarget.value))}
              style={{
                flex: 1,
                minWidth: 0,
                cursor: "pointer",
                accentColor: themeColor,
                height: "4px",
              }}
            />
          </div>
          <button style={buttonStyle} onClick={onShowQueue} title="Queue">
            <IoList />
          </button>
          <button
            style={{
              ...buttonStyle,
              color: isFavorite ? themeColor : buttonStyle.color,
              opacity: onToggleFavorite ? 1 : 0.5,
              cursor: onToggleFavorite ? "pointer" : "default",
            }}
            onClick={onToggleFavorite}
            disabled={!onToggleFavorite}
            aria-label={favoriteLabel}
            aria-pressed={isFavorite}
            title={favoriteLabel}
          >
            {isFavorite ? <IoHeart /> : <IoHeartOutline />}
          </button>
          <button style={buttonStyle} onClick={onShowLyrics} title="Lyrics">
            <IoDocumentTextOutline />
          </button>
        </div>
      </div>
    </div>
  );
};
