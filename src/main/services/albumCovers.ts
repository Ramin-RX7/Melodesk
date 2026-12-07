import { app } from "electron";
import path from "path";
import { readJson, writeJson } from "./jsonStore";

const file = path.join(app.getPath("userData"), "album_covers.json");

export function getAlbumCovers(): Record<string, string> {
  const saved = readJson<unknown>(file, null, { label: "album covers" });
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
  return Object.fromEntries(
    Object.entries(saved).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
    ),
  );
}

export function setAlbumCover(name: string, picture?: string) {
  const covers = new Map(Object.entries(getAlbumCovers()));
  if (picture) covers.set(name, picture);
  else covers.delete(name);
  return writeJson(file, Object.fromEntries(covers), { pretty: true });
}
