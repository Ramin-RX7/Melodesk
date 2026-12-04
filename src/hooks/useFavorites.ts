import { useEffect, useState } from "react";
import type { AppNotification } from "../renderer/types";

export function useFavorites(notify: (notification: AppNotification) => void) {
  const [favoriteIds, setFavoriteIds] = useState<string[]>();

  useEffect(() => {
    let acceptInitial = true;
    const unsubscribe = window.api.onFavoritesChanged((ids) => {
      acceptInitial = false;
      setFavoriteIds(ids);
    });
    void window.api.getFavorites().then(
      (ids) => {
        if (acceptInitial) setFavoriteIds(ids);
      },
      (error) => console.error("Failed to load favorites:", error),
    );
    return () => {
      acceptInitial = false;
      unsubscribe();
    };
  }, []);

  const setFavorite = async (path: string, favorited: boolean) => {
    try {
      if (await window.api.setFavorite(path, favorited)) return;
    } catch (error) {
      console.error("Failed to save favorites:", error);
    }
    notify({ level: "error", message: "Favorites couldn't be updated. Try again." });
  };

  return { favoriteIds, setFavorite };
}
