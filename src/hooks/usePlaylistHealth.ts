import { useCallback, useEffect, useRef, useState } from "react";
import type { UnavailablePlaylist } from "../types/libraryHealth";
import type { AppNotification, FileItem } from "../renderer/types";

export function usePlaylistHealth(
  enabled: boolean,
  tracks: FileItem[],
  notify: (notification: AppNotification) => void,
) {
  const [playlists, setPlaylists] = useState<UnavailablePlaylist[]>();
  const [error, setError] = useState(false);
  const latest = useRef({ revision: 0 });
  const load = useCallback(async () => {
    const request = ++latest.current.revision;
    try {
      const current = await window.api.getUnavailablePlaylistEntries();
      if (request === latest.current.revision) {
        setPlaylists(current);
        setError(false);
      }
    } catch (error) {
      console.error("Couldn’t check playlists:", error);
      if (request === latest.current.revision) setError(true);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const current = latest.current;
    void load();
    const unsubscribe = window.api.onPlaylistsChanged(load);
    return () => {
      current.revision++;
      unsubscribe();
    };
  }, [enabled, tracks, load]);

  const remove = async (playlist: UnavailablePlaylist, indices: number[]) => {
    try {
      const result = await window.api.removeUnavailablePlaylistEntries(
        playlist.id,
        playlist.songs,
        indices,
      );
      await load();
      if (result === "removed") return true;
      if (result === "changed") {
        notify({
          level: "info",
          message: "The playlist or file availability changed. Review the current entries.",
        });
        return false;
      }
    } catch (error) {
      console.error("Couldn’t remove unavailable entries:", error);
    }
    notify({ level: "error", message: "Couldn’t remove unavailable entries. Try again." });
    return false;
  };
  return { playlists, error, remove };
}
