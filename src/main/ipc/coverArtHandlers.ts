import { replaceMp4Tags } from "../services/mp4Tags";
import { tagFormat } from "../../utils/mediaFormats";
import { BrowserWindow, dialog, ipcMain, nativeImage } from "electron";
import { randomUUID } from "crypto";
import { constants } from "fs";
import fs from "fs/promises";
import path from "path";
import type { CoverArtResult, CoverArtScope, CoverArtTarget } from "../../renderer/types";
import { getAlbumCovers, setAlbumCover } from "../services/albumCovers";
import { broadcastArtworkChanged } from "../services/artCacheService";
import { getCache, getCacheList } from "../services/cacheService";
import { getConfig } from "../services/configService";
import { hashPath } from "../services/hashUtil";
import { findEditableTrack } from "../services/library/findEditableTrack";
import { isSameOrInside } from "../services/library/libraryPaths";
import { updateLibrary } from "../services/library/libraryUpdater";
import { saveArt } from "../services/metadataService";
import { replaceMp3Cover, type CoverImage } from "../services/mp3Cover";
import { fileRevision, serializeTagWrite } from "../services/tagWrites";

import { getSession, saveSession } from "../services/sessionService";

type Picked = CoverImage & { token: string; expires: number; inUse: boolean };
const picked = new Map<number, Picked>();
const watched = new WeakSet<Electron.WebContents>();
const maxBytes = 10 * 1024 * 1024;
const lifetime = 30 * 60 * 1000;

function scopeOf(value: unknown): CoverArtScope | undefined {
  if (!value || typeof value !== "object" || !("type" in value)) return;
  if (
    value.type === "album" &&
    "name" in value &&
    typeof value.name === "string" &&
    value.name.trim()
  ) {
    return { type: "album", name: value.name };
  }
  if (
    value.type === "song" &&
    "path" in value &&
    typeof value.path === "string" &&
    path.isAbsolute(value.path)
  ) {
    return { type: "song", path: value.path };
  }
}

function group(scope: CoverArtScope) {
  const roots = getConfig().libraryPaths;
  const tracks = getCacheList().filter(
    (track) =>
      track.isMedia && !track.isDirectory && roots.some((root) => isSameOrInside(track.path, root)),
  );
  if (scope.type === "album") return tracks.filter((item) => item.metadata?.album === scope.name);
  const seed = getCache()[hashPath(scope.path)];
  if (!seed || !tracks.some((item) => item.path === seed.path)) return [];
  const album = seed.metadata?.album;
  return album
    ? [seed, ...tracks.filter((item) => item.path !== seed.path && item.metadata?.album === album)]
    : [seed];
}

async function targetFor(track: CoverArtTarget["track"]): Promise<CoverArtTarget> {
  if (!tagFormat(track.path)) {
    return { track, unavailable: "Embedded cover editing is available for MP3 and MP4 files." };
  }
  try {
    const stats = await fs.lstat(track.path, { bigint: true });
    if (stats.isFile() && (await findEditableTrack(track.path))) {
      await fs.access(track.path, constants.W_OK);
      return { track, revision: fileRevision(stats) };
    }
  } catch {
    // Files can go offline between the library scan and opening the editor.
  }
  return { track, unavailable: "This file is unavailable or read-only." };
}

export function registerCoverArtHandlers() {
  ipcMain.handle("get-album-covers", () => getAlbumCovers());
  ipcMain.handle("get-cover-art-targets", async (_event, input: unknown) => {
    const scope = scopeOf(input);
    const tracks = scope ? group(scope) : [];
    const artists = new Set(
      tracks.map(({ metadata }) =>
        (metadata?.artist || metadata?.artists?.[0] || "").trim().toLowerCase(),
      ),
    );
    return { mixedArtists: artists.size > 1, tracks: await Promise.all(tracks.map(targetFor)) };
  });

  ipcMain.handle("pick-cover-art-image", async ({ sender }) => {
    const owner = BrowserWindow.fromWebContents(sender);
    const last = getSession()?.lastPickedImage;
    const options: Electron.OpenDialogOptions = {
      properties: ["openFile"],
      defaultPath: last ? path.dirname(last) : undefined,
      filters: [{ name: "Cover images", extensions: ["jpg", "jpeg", "png"] }],
    };
    const result = await (owner
      ? dialog.showOpenDialog(owner, options)
      : dialog.showOpenDialog(options));
    if (result.canceled || !result.filePaths[0]) return null;
    const source = result.filePaths[0];
    const handle = await fs.open(source, "r");
    try {
      const { size } = await handle.stat();
      if (size <= 0 || size > maxBytes) throw new Error("Cover image size");
      const bytes = Buffer.alloc(size);
      if ((await handle.read(bytes, 0, size, 0)).bytesRead !== size)
        throw new Error("Cover image read");
      const mime = bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          ? "image/jpeg"
          : undefined;
      if (!mime) throw new Error("Cover image type");
      const image = nativeImage.createFromBuffer(bytes);
      const { width, height } = image.getSize();
      if (image.isEmpty() || width > 6000 || height > 6000)
        throw new Error("Cover image dimensions");
      const token = randomUUID();
      if (sender.isDestroyed()) return null;
      if (!watched.has(sender)) {
        watched.add(sender);
        sender.once("destroyed", () => picked.delete(sender.id));
      }
      picked.set(sender.id, { bytes, mime, token, expires: Date.now() + lifetime, inUse: false });
      saveSession({ lastPickedImage: source });
      const preview =
        Math.max(width, height) > 512
          ? image.resize(width >= height ? { width: 512 } : { height: 512 })
          : image;
      return { token, preview: preview.toDataURL() };
    } finally {
      await handle.close();
    }
  });

  ipcMain.handle(
    "save-cover-art",
    async (
      { sender },
      input: unknown,
      token: unknown,
      targets: unknown,
    ): Promise<CoverArtResult | null> => {
      const scope = scopeOf(input);
      const image = picked.get(sender.id);
      if (
        !scope ||
        !image ||
        image.token !== token ||
        image.expires < Date.now() ||
        image.inUse ||
        !Array.isArray(targets) ||
        !targets.length
      )
        return null;

      const candidates = new Map(group(scope).map((track) => [track.path, track]));
      const seen = new Set<string>();
      const results: CoverArtResult["results"] = [];
      image.inUse = true;
      try {
        for (const selection of targets) {
          if (
            !selection ||
            typeof selection.path !== "string" ||
            typeof selection.revision !== "string"
          )
            continue;
          const { path: file, revision } = selection as { path: string; revision: string };
          if (seen.has(file)) continue;
          seen.add(file);
          const track = candidates.get(file);
          if (!track) {
            results.push({ path: file, status: "changed" });
            continue;
          }
          const result = await serializeTagWrite(file, async () => {
            const current = await findEditableTrack(file).catch(() => undefined);
            if (!current || current.metadata?.album !== track.metadata?.album)
              return { status: "changed" } as const;
            return tagFormat(file) === "mp4"
              ? replaceMp4Tags(file, revision, { cover: image })
              : replaceMp3Cover(file, revision, image);
          });
          if (result.status === "saved")
            results.push({
              path: file,
              status: "saved",
              track: { ...track, metadata: result.metadata },
            });
          else results.push({ path: file, status: result.status });
        }
        const saved = results
          .filter((result) => result.status === "saved")
          .map((result) => result.path);
        let albumCover: CoverArtResult["albumCover"];
        if (saved.length) {
          if (scope.type === "album") {
            const picture = saveArt(image.bytes, image.mime);
            albumCover = picture && setAlbumCover(scope.name, picture) ? "saved" : "write-failed";
            if (albumCover === "saved") broadcastArtworkChanged();
          }
          void updateLibrary(saved);
        }
        return { results, albumCover };
      } finally {
        image.inUse = false;
      }
    },
  );

  ipcMain.handle("reset-album-cover", (_event, name: unknown) => {
    if (typeof name !== "string" || !group({ type: "album", name }).length || !setAlbumCover(name))
      return false;
    broadcastArtworkChanged();
    return true;
  });
}
