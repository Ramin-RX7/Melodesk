import { IoArrowDown, IoArrowUp, IoClose } from "react-icons/io5";
import {
  DEFAULT_HOME_SECTIONS,
  HOME_SECTION_LABELS,
  type HomePreferences,
} from "../../../types/homeLayout";
import type { Playlist } from "../../types";
import { ArtworkDialog, artworkButton } from "../ArtworkDialog";
import styles from "./HomeView.module.css";

type Props = {
  sections: HomePreferences["homeSections"];
  pinIds: HomePreferences["pinnedPlaylistIds"];
  playlists: Playlist[];
  onChange: (changes: Partial<HomePreferences>) => void;
  onClose: () => void;
};

function MoveButtons({
  name,
  index,
  length,
  onMove,
}: {
  name: string;
  index: number;
  length: number;
  onMove: (target: number) => void;
}) {
  return (
    <>
      <button
        type="button"
        className={artworkButton}
        aria-label={`Move ${name} up`}
        aria-disabled={index === 0}
        onClick={() => index > 0 && onMove(index - 1)}
      >
        <IoArrowUp aria-hidden />
      </button>
      <button
        type="button"
        className={artworkButton}
        aria-label={`Move ${name} down`}
        aria-disabled={index === length - 1}
        onClick={() => index < length - 1 && onMove(index + 1)}
      >
        <IoArrowDown aria-hidden />
      </button>
    </>
  );
}

function swapped<T>(items: T[], first: number, second: number) {
  const result = [...items];
  [result[first], result[second]] = [result[second], result[first]];
  return result;
}

export function CustomizeHomeDialog({ sections, pinIds, playlists, onChange, onClose }: Props) {
  return (
    <ArtworkDialog title="Customize Home" onClose={onClose}>
      <ul className={styles.customList} aria-label="Home sections">
        {sections.map((section, index) => {
          const label = HOME_SECTION_LABELS[section.id];
          return (
            <li key={section.id} className={styles.customItem}>
              <label>
                <input
                  type="checkbox"
                  checked={section.visible}
                  onChange={(event) => {
                    const visible = event.target.checked;
                    onChange({
                      homeSections: sections.map((item) =>
                        item.id === section.id ? { ...item, visible } : item,
                      ),
                    });
                  }}
                />
                {label}
              </label>
              <MoveButtons
                name={label}
                index={index}
                length={sections.length}
                onMove={(target) => onChange({ homeSections: swapped(sections, index, target) })}
              />
            </li>
          );
        })}
      </ul>
      <section>
        <h4 className={styles.customHeading}>Pinned playlists</h4>
        {playlists.length ? (
          <ul className={styles.customList} aria-label="Pinned playlist order">
            {playlists.map(({ id, name }, index) => (
              <li key={id} className={styles.customItem}>
                <span title={name}>{name}</span>
                <MoveButtons
                  name={name}
                  index={index}
                  length={playlists.length}
                  onMove={(target) =>
                    onChange({
                      pinnedPlaylistIds: swapped(
                        pinIds,
                        pinIds.indexOf(id),
                        pinIds.indexOf(playlists[target].id),
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className={artworkButton}
                  aria-label={`Unpin ${name} from Home`}
                  onClick={() =>
                    onChange({ pinnedPlaylistIds: pinIds.filter((pin) => pin !== id) })
                  }
                >
                  <IoClose aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.customEmpty}>
            Pin playlists from the Playlists tab to see them here.
          </p>
        )}
      </section>
      <div className={styles.customFooter}>
        <button
          type="button"
          className={artworkButton}
          onClick={() => onChange({ homeSections: DEFAULT_HOME_SECTIONS })}
        >
          Reset layout
        </button>
        <button type="button" className={artworkButton} onClick={onClose}>
          Done
        </button>
      </div>
    </ArtworkDialog>
  );
}
