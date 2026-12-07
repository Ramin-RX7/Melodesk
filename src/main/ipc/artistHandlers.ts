import { app, ipcMain, dialog } from "electron";
import fs from "fs";
import path from "path";
import crypto from "crypto";

import {
  ART_CACHE_DIR,
  broadcastArtworkChanged,
  contentHash,
  removeArtistPicture,
} from "../services/artCacheService";
import { readJson, writeJson } from "../services/jsonStore";
import { getSession, saveSession } from "../services/sessionService";

const ARTISTS_DIR = path.join(app.getPath("userData"), "artists");

interface ArtistInfo {
  name: string;
  bio?: string;
  picture?: string;
}

const artistPath = (name: string) =>
  path.join(ARTISTS_DIR, `${crypto.createHash("md5").update(name).digest("hex")}.json`);

const readArtist = (name: string): ArtistInfo =>
  readJson<ArtistInfo>(artistPath(name), { name }, { label: `artist info for "${name}"` });

// Pictures of every artist that has one, by artist name.
export const getAllArtistPictures = (): Record<string, string> => {
  const pictures: Record<string, string> = {};
  if (!fs.existsSync(ARTISTS_DIR)) return pictures;
  for (const file of fs.readdirSync(ARTISTS_DIR).filter((f) => f.endsWith(".json"))) {
    const info = readJson<ArtistInfo | null>(path.join(ARTISTS_DIR, file), null, {
      label: "artist info",
    });
    if (info?.name && info.picture) pictures[info.name] = info.picture;
  }
  return pictures;
};

export function setupArtistHandlers() {
  if (!fs.existsSync(ARTISTS_DIR)) fs.mkdirSync(ARTISTS_DIR);
  if (!fs.existsSync(ART_CACHE_DIR)) fs.mkdirSync(ART_CACHE_DIR);

  ipcMain.handle("get-artist-info", async (_event, name: string) => {
    return readArtist(name);
  });

  // Pictures of every artist that has one, by artist name: one call for a whole grid of cards.
  ipcMain.handle("get-artist-pictures", async () => getAllArtistPictures());

  ipcMain.handle("update-artist-info", async (_event, name: string, data: Partial<ArtistInfo>) => {
    const previous = readArtist(name);
    const updatedInfo = { ...previous, ...data, name }; // Ensure name isn't overwritten
    writeJson(artistPath(name), updatedInfo, { pretty: true });
    if (previous.picture && previous.picture !== updatedInfo.picture) {
      removeArtistPicture(previous.picture, Object.values(getAllArtistPictures()));
    }
    return updatedInfo;
  });

  ipcMain.handle(
    "set-artist-picture",
    (_event, name: unknown, picture: unknown): ArtistInfo | null => {
      if (typeof name !== "string" || !name.trim()) return null;
      if (
        picture !== null &&
        (typeof picture !== "string" ||
          path.resolve(picture) !== path.join(ART_CACHE_DIR, path.basename(picture)) ||
          !/^artist_[a-f0-9]{40}\.(jpg|jpeg|png|webp)$/.test(path.basename(picture)) ||
          !fs.lstatSync(picture, { throwIfNoEntry: false })?.isFile())
      )
        return null;
      const previous = readArtist(name);
      const updated = { ...previous };
      if (typeof picture === "string") updated.picture = picture;
      else delete updated.picture;
      if (!writeJson(artistPath(name), updated, { pretty: true })) return null;
      if (previous.picture && previous.picture !== updated.picture) {
        removeArtistPicture(previous.picture, Object.values(getAllArtistPictures()));
      }
      broadcastArtworkChanged();
      return updated;
    },
  );

  ipcMain.handle("select-artist-image", async () => {
    // Opens in the folder of the image picked last time.
    const last = getSession()?.lastPickedImage;
    const lastFolder = last && path.dirname(last);
    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ["openFile"],
      defaultPath: lastFolder && fs.existsSync(lastFolder) ? lastFolder : undefined,
      filters: [{ name: "Images", extensions: ["jpg", "jpeg", "png", "webp"] }],
    });

    if (canceled || filePaths.length === 0) return null;

    const sourcePath = filePaths[0];
    saveSession({ lastPickedImage: sourcePath });
    const data = fs.readFileSync(sourcePath);
    const destPath = path.join(
      ART_CACHE_DIR,
      `artist_${contentHash(data)}${path.extname(sourcePath).toLowerCase()}`,
    );
    if (!fs.existsSync(destPath)) fs.writeFileSync(destPath, data);
    return destPath;
  });
}
