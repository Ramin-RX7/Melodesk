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
  if (!getFavoriteSongId(filePath)) return "failed";
  return setFavorites([filePath], favorited);
}

export function setFavorites(paths: unknown, favorited: unknown) {
  if (typeof favorited !== "boolean") return "failed";
  if (!Array.isArray(paths) || !paths.length) return "failed";
  const ids = new Set(paths.map(getFavoriteSongId).filter((id): id is string => !!id));
  if (!ids.size) return "failed";
  const current = getFavorites();
  const currentIds = new Set(current);
  const next = favorited
    ? [...[...ids].reverse().filter((id) => !currentIds.has(id)), ...current]
    : current.filter((id) => !ids.has(id));
  if (next.length === current.length) return "unchanged";
  if (!writeJson(file, next)) return "failed";
  favorites = next;
  return "changed";
}
