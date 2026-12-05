import { IoSwapVertical } from "react-icons/io5";

import { formatDuration } from "../../../utils/time";
import { colors } from "../../theme/colors";

type QueueHeaderProps = {
  totalSongs: number;
  totalDuration: number;
  onClear: () => void;
  onSaveAsPlaylist: () => void;
  scrollToCurrent: () => void;
  isCustomOrder: boolean;
};

export function QueueHeader({
  totalSongs,
  totalDuration,
  onClear,
  onSaveAsPlaylist,
  scrollToCurrent,
  isCustomOrder,
}: QueueHeaderProps) {
  return (
    <div
      style={{
        padding: "20px 30px",
        borderBottom: `1px solid ${colors.borderFaint}`,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        backgroundColor: colors.bgSurface,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
        <h2 style={{ margin: 0 }}>
          Play Queue ({totalSongs} songs: {formatDuration(totalDuration)})
        </h2>
        {isCustomOrder && (
          <span
            title="You changed the order of the queue"
            style={{
              display: "flex",
              alignItems: "center",
              gap: "4px",
              fontSize: "12px",
              color: colors.textDim,
              border: `1px solid ${colors.borderSubtle}`,
              borderRadius: "10px",
              padding: "2px 8px",
            }}
          >
            <IoSwapVertical /> Custom order
          </span>
        )}
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", gap: "10px" }}>
        <button
          onClick={scrollToCurrent}
          style={{
            background: colors.bgControl,
            border: `1px solid ${colors.borderSubtle}`,
            color: colors.textPrimary,
            padding: "6px 12px",
            borderRadius: "6px",
            cursor: "pointer",
            fontSize: "12px",
          }}
        >
          Go to current
        </button>
        <button
          onClick={onSaveAsPlaylist}
          disabled={totalSongs === 0}
          style={{
            background: colors.bgControl,
            border: `1px solid ${colors.borderSubtle}`,
            color: totalSongs ? colors.textPrimary : colors.textDim,
            padding: "6px 12px",
            borderRadius: "6px",
            cursor: totalSongs ? "pointer" : "default",
            fontSize: "12px",
          }}
        >
          Save Queue as Playlist
        </button>
        <button
          onClick={onClear}
          style={{
            background: "none",
            border: `1px solid ${colors.border}`,
            color: colors.textDim,
            padding: "6px 12px",
            borderRadius: "4px",
            cursor: "pointer",
            fontSize: "12px",
          }}
        >
          Clear Queue
        </button>
      </div>
    </div>
  );
}
