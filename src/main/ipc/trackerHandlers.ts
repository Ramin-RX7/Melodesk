import { BrowserWindow, ipcMain } from "electron";

import { getPlayCounts, getRecentPlays, recordPlay } from "../services/trackerService";
import { smartPlaylistChanged } from "../services/smartPlaylistEvents";

export function registerTrackerHandlers() {
  ipcMain.handle("record-play", (_event, hash: string, timestamp?: number) => {
    recordPlay(hash, timestamp);
    smartPlaylistChanged("history");
    for (const window of BrowserWindow.getAllWindows())
      window.webContents.send("smart-playlist-history-changed");
  });

  ipcMain.handle("get-play-counts", () => {
    return getPlayCounts();
  });

  ipcMain.handle("get-recent-plays", (_event, limit?: number) => {
    return getRecentPlays(limit);
  });
}
