import { app } from "electron";
import path from "path";
import { getCache } from "./cacheService";
import { hashPath } from "./hashUtil";
import { readJson, writeJson } from "./jsonStore";

const file = path.join(app.getPath("userData"), "favorites.json");
let favorites: string[] | undefined;

export function getFavorites() {
  if (!favorites) {
    const saved = readJson<unknown>(file, [], { label: "favorites" });
    favorites = Array.isArray(saved)
      ? [...new Set(saved.filter((id): id is string => typeof id === "string" && id.length > 0))]
      : [];
  }
  return favorites;
}

export function getFavoriteSongId(filePath: unknown) {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return;
  const song = getCache()[hashPath(filePath)];
  if (song?.isMedia && !song.isDirectory) return song.hash;
}

export function setFavorite(filePath: unknown, favorited: unknown) {
  if (typeof favorited !== "boolean") return "failed";
  const id = getFavoriteSongId(filePath);
  if (!id) return "failed";
  const current = getFavorites();
  if (current.includes(id) === favorited) return "unchanged";

  const next = favorited ? [id, ...current] : current.filter((entry) => entry !== id);
  if (!writeJson(file, next)) return "failed";
  favorites = next;
  return "changed";
}
