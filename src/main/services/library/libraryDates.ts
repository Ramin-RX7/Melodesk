import { app } from "electron";
import path from "path";
import type { FileItem } from "../../../renderer/types";
import { readJson, writeJson } from "../jsonStore";
import { hashPath } from "../hashUtil";

const file = path.join(app.getPath("userData"), "library_dates.json");
let dates: Record<string, number | null> | undefined;
const idOf = (track: FileItem) => track.hash ?? hashPath(track.path);
export const libraryDates = () =>
  (dates ??= readJson<Record<string, number | null>>(file, {}, { label: "library dates" }));

export function recordLibraryDates(previous: FileItem[], current: FileItem[]) {
  const saved = libraryDates();
  const next = { ...saved };
  const now = Date.now();
  for (const track of previous) next[idOf(track)] ??= null;
  for (const track of current) {
    const id = idOf(track);
    if (!Object.prototype.hasOwnProperty.call(next, id)) next[id] = now;
  }
  if (Object.keys(next).length !== Object.keys(saved).length && writeJson(file, next)) dates = next;
}
