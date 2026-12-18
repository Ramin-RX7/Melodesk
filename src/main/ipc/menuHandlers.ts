import { BrowserWindow, ipcMain, Menu, MenuItemConstructorOptions } from "electron";

import {
  BulkSongAction,
  ContextMenuAction,
  FileItem,
  GroupContextMenuAction,
} from "../../renderer/types";
import { artistsOf } from "../../utils/metadata";
import { getRegularPlaylists } from "./playlistHandlers";
import { getFavorites, getFavoriteSongId } from "../services/favoritesService";

export function registerMenuHandlers() {
  ipcMain.handle(
    "show-bulk-song-menu",
    (event, options: { count: number; queue: boolean; playlist: boolean }) =>
      new Promise<BulkSongAction | null>((resolve) => {
        if (!Number.isSafeInteger(options?.count) || options.count < 1) return resolve(null);
        const item = (label: string, action: BulkSongAction): MenuItemConstructorOptions => ({
          label,
          click: () => resolve(action),
        });
        const playlists = getRegularPlaylists();
        const template: MenuItemConstructorOptions[] = [
          { label: `${options.count} selected`, enabled: false },
          item("Play Selection", { type: "play-selection" }),
          item("Shuffle Selection", { type: "shuffle-selection" }),
          item("Play Next", { type: "play-next" }),
          item("Add to End of Queue", { type: "append-queue" }),
          { type: "separator" },
          {
            label: "Add to Playlist",
            enabled: playlists.length > 0,
            submenu: playlists.map((playlist) =>
              item(playlist.name, { type: "add-playlist", playlistId: playlist.id }),
            ),
          },
          item("Create Playlist from Selection", { type: "create-playlist" }),
          item("Add to Favorites", { type: "favorites", favorited: true }),
          item("Remove from Favorites", { type: "favorites", favorited: false }),
          { type: "separator" },
          item("Edit Tags…", { type: "edit-tags" }),
        ];
        if (options.queue === true || options.playlist === true)
          template.push({ type: "separator" });
        if (options.queue === true)
          template.push(
            item("Move to Play Next", { type: "move-queue-next" }),
            item("Move to End of Queue", { type: "move-queue-end" }),
            item("Remove from Queue", { type: "remove-queue" }),
          );
        if (options.playlist === true)
          template.push(item("Remove from This Playlist", { type: "remove-playlist" }));
        Menu.buildFromTemplate(template).popup({
          window: BrowserWindow.fromWebContents(event.sender)!,
          callback: () => setTimeout(() => resolve(null), 10),
        });
      }),
  );
  ipcMain.handle("show-group-context-menu", (event, _groupName: string) => {
    return new Promise((resolve) => {
      let actionSelected = false;
      const playlists = getRegularPlaylists();

      const handleAction = (action: GroupContextMenuAction) => {
        actionSelected = true;
        resolve(action);
      };

      const template: MenuItemConstructorOptions[] = [
        { label: "Play", click: () => handleAction({ type: "group-play" }) },
        { label: "Play Next", click: () => handleAction({ type: "group-play-next" }) },
        { type: "separator" as const },
      ];

      if (playlists.length > 0) {
        template.push({
          label: "Add to Playlist",
          submenu: playlists.map((p) => ({
            label: p.name,
            click: () => handleAction({ type: "group-add-to-playlist", playlistId: p.id }),
          })),
        });
      } else {
        template.push({ label: "Add to Playlist", enabled: false });
      }

      const menu = Menu.buildFromTemplate(template);
      menu.popup({
        window: BrowserWindow.fromWebContents(event.sender)!,
        callback: () => {
          setTimeout(() => {
            if (!actionSelected) resolve(null);
          }, 10);
        },
      });
    });
  });

  ipcMain.handle("show-song-context-menu", (event, song: FileItem | null, allowSelect: unknown) => {
    return new Promise((resolve) => {
      let actionSelected = false;
      const playlists = getRegularPlaylists();

      const handleAction = (action: ContextMenuAction) => {
        actionSelected = true;
        resolve(action);
      };

      const template: MenuItemConstructorOptions[] = [
        { label: "Play Next", click: () => handleAction({ type: "play-next" }) },
        { type: "separator" as const },
        {
          label: "Go to Album",
          click: () => handleAction({ type: "go-to-album" }),
          enabled: !!song?.metadata?.album,
        },
      ];

      const songId = getFavoriteSongId(song?.path);
      if (songId) {
        const favorited = getFavorites().includes(songId);
        template.splice(1, 0, {
          label: favorited ? "Remove from Favorites" : "Add to Favorites",
          click: () => handleAction({ type: "set-favorite", favorited: !favorited }),
        });
      }

      // Songs without an artist tag lead to the "Unknown Artist" page.
      const artists = song ? artistsOf(song) : [];
      if (artists.length === 1) {
        template.push({
          label: "Go to Artist",
          click: () => handleAction({ type: "go-to-artist", artist: artists[0] }),
        });
      } else if (artists.length > 1) {
        template.push({
          label: "Go to Artist",
          submenu: artists.map((a: string) => ({
            label: a,
            click: () => handleAction({ type: "go-to-artist", artist: a }),
          })),
        });
      }

      template.push({ label: "Open Details", click: () => handleAction({ type: "open-details" }) });
      if (song && allowSelect === true)
        template.push({ label: "Select", click: () => handleAction({ type: "select-song" }) });
      template.push({ type: "separator" as const });

      if (playlists.length > 0) {
        template.push({
          label: "Add to Playlist",
          submenu: playlists.map((p) => ({
            label: p.name,
            click: () => handleAction({ type: "add-to-playlist", playlistId: p.id }),
          })),
        });
      } else {
        template.push({ label: "Add to Playlist", enabled: false });
      }

      const menu = Menu.buildFromTemplate(template);
      menu.popup({
        window: BrowserWindow.fromWebContents(event.sender)!,
        callback: () => {
          // Slight delay to ensure click handler fires first if clicked
          setTimeout(() => {
            if (!actionSelected) resolve(null);
          }, 10);
        },
      });
    });
  });
}
