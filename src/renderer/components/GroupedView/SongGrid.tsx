import { useMemo } from "react";
import { FileItem, UserConfig } from "../../types";
import { songRows, useSongSelection, type SongMenu } from "../../../hooks/useSongSelection";
import { VirtualGrid } from "../VirtualGrid";
import { SONG_CARD_HEIGHT, SongCard } from "./SongCard";
import type { ArtistAlbumSection } from "./groupedView.utils";
import styles from "./GroupedView.module.css";

type Props = {
  songs: FileItem[];
  sections?: ArtistAlbumSection[];
  currentTrack?: FileItem | null;
  config: UserConfig | null;
  themeColor: string;
  onSongClick: (song: FileItem, queue: FileItem[]) => void;
  onContextMenu?: SongMenu;
};

type GridItem =
  | { kind: "album"; section: ArtistAlbumSection }
  | { kind: "song"; song: FileItem; index: number; queue: FileItem[] };

const albumHeadings = {
  matches: (item: GridItem) => item.kind === "album",
  estimateHeight: 34,
};

export function SongGrid({
  songs,
  sections,
  currentTrack,
  config,
  themeColor,
  onSongClick,
  onContextMenu,
}: Props) {
  const selectable = useMemo(() => ({ songs: songRows(songs) }), [songs]);
  const bind = useSongSelection(selectable, onContextMenu);
  const doubleClickToPlay = config?.doubleClickToPlay ?? true;
  const items = useMemo<GridItem[]>(() => {
    if (!sections) {
      return songs.map((song, index) => ({ kind: "song", song, index, queue: songs }));
    }

    const rows: GridItem[] = [];
    let index = 0;
    for (const section of sections) {
      rows.push({ kind: "album", section });
      for (const song of section.songs) {
        rows.push({ kind: "song", song, index, queue: section.songs });
        index++;
      }
    }
    return rows;
  }, [sections, songs]);

  return (
    <div className={styles.page}>
      <VirtualGrid
        items={items}
        minItemWidth={180}
        gap={25}
        estimateRowHeight={SONG_CARD_HEIGHT}
        fullWidth={sections ? albumHeadings : undefined}
        getKey={(item) =>
          item.kind === "song" ? `song:${item.song.path}` : `album:${item.section.album ?? ""}`
        }
        renderItem={(item) =>
          item.kind === "album" ? (
            <div className={styles.albumSectionHeading}>
              <h3>{item.section.album ?? "Other Songs"}</h3>
              {item.section.year !== undefined && <span>{item.section.year}</span>}
            </div>
          ) : (
            <SongCard
              song={item.song}
              selection={bind("songs", item.index)}
              currentTrack={currentTrack}
              themeColor={themeColor}
              onClick={() => {
                if (!doubleClickToPlay) onSongClick(item.song, item.queue);
              }}
              onDoubleClick={() => {
                if (doubleClickToPlay) onSongClick(item.song, item.queue);
              }}
              onContextMenu={(e) => onContextMenu?.(e, item.song)}
            />
          )
        }
      />
    </div>
  );
}
