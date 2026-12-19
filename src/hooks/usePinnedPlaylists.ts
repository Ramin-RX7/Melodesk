import { useEffect, useState } from "react";
import type { Playlist } from "../renderer/types";

export function usePinnedPlaylists(enabled: boolean) {
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let latest = 0;
    const load = () => {
      const request = ++latest;
      void window.api
        .getPlaylists()
        .then((items) => {
          if (active && latest === request) setPlaylists(items);
        })
        .catch(console.error);
    };
    const unsubscribe = window.api.onPlaylistsChanged(load);
    load();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [enabled]);
  return playlists;
}
