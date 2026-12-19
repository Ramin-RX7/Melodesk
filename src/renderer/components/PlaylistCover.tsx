import { IoFlame, IoHeart, IoMusicalNote, IoTime } from "react-icons/io5";
import type { FileItem, Playlist } from "../types";
import { colors } from "../theme/colors";

const icons = new Map([
  ["__recently_played__", IoTime],
  ["__most_played__", IoFlame],
  ["__favorites__", IoHeart],
]);

export function PlaylistCover({
  playlist,
  tracks,
  themeColor,
}: {
  playlist: Playlist;
  tracks: ReadonlyMap<string, FileItem>;
  themeColor: string;
}) {
  const covers = new Set<string>();
  for (const file of playlist.songs) {
    const picture = tracks.get(file)?.metadata?.picture;
    if (picture) covers.add(picture);
    if (covers.size === 4) break;
  }
  if (!covers.size) {
    const icon = icons.get(playlist.id);
    const Icon = icon ?? IoMusicalNote;
    return (
      <span
        style={{
          width: "100%",
          height: "100%",
          display: "grid",
          placeItems: "center",
          background: colors.borderSubtle,
        }}
      >
        <Icon aria-hidden style={{ fontSize: 50, color: icon ? themeColor : colors.textIcon }} />
      </span>
    );
  }
  const collage = covers.size === 4;
  return (
    <span
      style={{
        display: "grid",
        width: "100%",
        height: "100%",
        gridTemplateColumns: collage ? "1fr 1fr" : "1fr",
        gridTemplateRows: collage ? "1fr 1fr" : "1fr",
      }}
    >
      {[...covers].slice(0, collage ? 4 : 1).map((picture) => (
        <img
          key={picture}
          alt=""
          loading="lazy"
          decoding="async"
          src={`media://${encodeURIComponent(picture)}`}
          style={{ width: "100%", height: "100%", minHeight: 0, minWidth: 0, objectFit: "cover" }}
        />
      ))}
    </span>
  );
}
