import { setupArtistHandlers } from "./artistHandlers";
import { registerConfigHandlers } from "./configHandlers";
import { registerCoverArtHandlers } from "./coverArtHandlers";
import { registerLibraryHandlers } from "./libraryHandlers";
import { registerLyricsHandlers } from "./lyricsHandlers";
import { registerMenuHandlers } from "./menuHandlers";
import { registerMetadataHandlers } from "./metadataHandlers";
import { setupPlaylistHandlers } from "./playlistHandlers";
import { registerShellHandlers } from "./shellHandlers";
import { setupSessionHandlers } from "./sessionHandlers";
import { registerTrackerHandlers } from "./trackerHandlers";

export function registerIpcHandlers() {
  setupArtistHandlers();
  setupPlaylistHandlers();
  setupSessionHandlers();
  registerConfigHandlers();
  registerCoverArtHandlers();
  registerLibraryHandlers();
  registerMenuHandlers();
  registerMetadataHandlers();
  registerLyricsHandlers();
  registerShellHandlers();
  registerTrackerHandlers();
}
