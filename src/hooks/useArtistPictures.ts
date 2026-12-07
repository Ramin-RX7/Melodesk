import { useCallback, useEffect, useState } from "react";

function useArtworkMap(type: "artist" | "album", enabled: boolean) {
  const [pictures, setPictures] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let revision = 0;
    const load = () => {
      const request = ++revision;
      const data = type === "artist" ? window.api.getArtistPictures() : window.api.getAlbumCovers();
      void data
        .then((loaded) => {
          if (active && request === revision) setPictures(loaded);
        })
        .catch(console.error);
    };
    const unsubscribe = window.api.onArtworkChanged(load);
    load();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [enabled, type]);

  const setPicture = useCallback((name: string, picture?: string) => {
    setPictures((prev) => {
      const next = { ...prev };
      if (picture) next[name] = picture;
      else delete next[name];
      return next;
    });
  }, []);
  return { pictures, setPicture };
}

export function useArtistPictures(enabled = true) {
  const { pictures, setPicture } = useArtworkMap("artist", enabled);
  return { artistPictures: pictures, setArtistPicture: setPicture };
}

export function useAlbumCovers(enabled: boolean) {
  return useArtworkMap("album", enabled).pictures;
}
