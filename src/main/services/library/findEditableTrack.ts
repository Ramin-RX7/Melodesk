import { tagFormat } from "../../../utils/mediaFormats";
import fs from "fs/promises";
import path from "path";
import { getCache } from "../cacheService";
import { getConfig } from "../configService";
import { hashPath } from "../hashUtil";
import { isSameOrInside, isSamePath } from "./libraryPaths";

export async function findEditableTrack(input: unknown) {
  if (typeof input !== "string" || !path.isAbsolute(input) || input.includes("\0")) return;
  const track = getCache()[hashPath(input)];
  if (!track?.isMedia || !tagFormat(track.path)) return;
  const roots = getConfig().libraryPaths.filter((root) => isSameOrInside(track.path, root));
  if (!roots.length) return;
  const realPath = await fs.realpath(track.path);
  for (const root of roots) {
    const realRoot = await fs.realpath(root);
    // A configured folder may itself be a link. The song must still be at the corresponding
    // location inside that folder, without a symlink redirecting it to a different file.
    if (isSamePath(realPath, path.join(realRoot, path.relative(root, track.path)))) return track;
  }
}
