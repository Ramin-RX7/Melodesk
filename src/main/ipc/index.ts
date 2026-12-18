import { setupArtistHandlers } from "./artistHandlers";
import { registerConfigHandlers } from "./configHandlers";
import { registerCoverArtHandlers } from "./coverArtHandlers";
import { registerLibraryHandlers } from "./libraryHandlers";
import { registerLibraryHealthHandlers } from "./libraryHealthHandlers";
import { registerLyricsHandlers } from "./lyricsHandlers";
import { registerMenuHandlers } from "./menuHandlers";
import { registerMetadataHandlers } from "./metadataHandlers";
import { setupPlaylistHandlers } from "./playlistHandlers";
import { registerShellHandlers } from "./shellHandlers";
import { setupSessionHandlers } from "./sessionHandlers";
import { registerTrackerHandlers } from "./trackerHandlers";

export function registerIpcHandlers() {
  ipcMain.handle("prepare-volume-analysis", (_event, file: unknown) => prepareVolumeAnalysis(file));
  ipcMain.handle(
    "store-volume-analysis",
    (_event, file: unknown, revision: unknown, gain: unknown) =>
      storeVolumeAnalysis(file, revision, gain),
  );
  setupArtistHandlers();
  setupPlaylistHandlers();
  setupSessionHandlers();
  registerConfigHandlers();
  registerCoverArtHandlers();
  registerLibraryHandlers();
  registerLibraryHealthHandlers();
  registerMenuHandlers();
  registerMetadataHandlers();
  registerLyricsHandlers();
  registerShellHandlers();
  registerTrackerHandlers();
}
import { ipcMain } from "electron";
import { prepareVolumeAnalysis, storeVolumeAnalysis } from "../services/volumeAnalysis";
