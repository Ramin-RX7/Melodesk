import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { BulkSongAction } from "../../../src/renderer/types";
import { renderApp } from "../../helpers/app";
import { song } from "../../helpers/songs";

const first = song({ title: "First song" });
const second = song({ title: "Second song" });
const third = song({ title: "Third song" });
const library = [first, second, third];
const main = () => within(screen.getByRole("main"));
const queueRows = () => Array.from(document.querySelectorAll<HTMLElement>("main [data-active]"));
const names = () =>
  queueRows().map(
    (row) =>
      library.find((track) => row.textContent.includes(track.metadata!.title!))?.metadata?.title,
  );

const start = async (options: Parameters<typeof renderApp>[0] = {}) => {
  const app = await renderApp({
    library,
    ...options,
    config: { restoreSession: true, ...options.config },
    session: {
      currentTrackPath: second.path,
      queue: [first.path, second.path, first.path, third.path],
      ...options.session,
    },
  });
  await app.user.click(within(screen.getByRole("navigation")).getByText("Queue"));
  await waitFor(() => expect(queueRows()).toHaveLength(4));
  return app;
};

const selectAndApply = async (
  api: Awaited<ReturnType<typeof start>>["api"],
  action: BulkSongAction,
  indices: number[],
) => {
  api.showBulkSongMenu.mockResolvedValueOnce(action);
  for (const index of indices) fireEvent.click(queueRows()[index], { ctrlKey: true });
  fireEvent.contextMenu(queueRows()[indices.at(-1)!]);
  await waitFor(() =>
    expect(api.showBulkSongMenu).toHaveBeenLastCalledWith({
      count: indices.length,
      queue: true,
      playlist: false,
    }),
  );
};

it.each([
  ["play-selection", [first.metadata!.title, third.metadata!.title]],
  [
    "play-next",
    ["First song", "Second song", "First song", "First song", "First song", "Third song"],
  ],
  [
    "append-queue",
    ["First song", "Second song", "First song", "Third song", "First song", "Third song"],
  ],
  ["move-queue-next", ["Second song", "First song", "Third song", "First song"]],
  ["move-queue-end", ["Second song", "First song", "First song", "Third song"]],
  ["remove-queue", ["Second song", "First song"]],
] as const)("applies %s in displayed order", async (type, expected) => {
  const { api } = await start();
  await selectAndApply(api, { type }, type === "play-next" ? [0, 2] : [0, 3]);
  await waitFor(() => expect(names()).toEqual(expected));
});

it("honors current-track removal settings", async () => {
  const { api, audio } = await start({ config: { removeCurrentSongBehavior: "prevent" } });
  const src = audio.getAttribute("src");
  await selectAndApply(api, { type: "remove-queue" }, [0, 1]);
  await waitFor(() => expect(names()).toEqual(["Second song", "First song", "Third song"]));
  expect(audio.getAttribute("src")).toBe(src);
});

it("continues at the next surviving queue occurrence when current-track removal is enabled", async () => {
  const { api, audio, user } = await start({ config: { removeCurrentSongBehavior: "play-next" } });
  await selectAndApply(api, { type: "remove-queue" }, [0, 1]);
  await waitFor(() => expect(names()).toEqual(["First song", "Third song"]));
  expect(audio.getAttribute("src")).toContain(encodeURIComponent(first.path.replace(/\\/g, "/")));
  const source = audio.getAttribute("src");
  audio.currentTime = 8;
  await user.click(await screen.findByRole("button", { name: "Undo" }));
  expect(names()).toEqual(["First song", "Second song", "First song", "Third song"]);
  expect(queueRows().findIndex((row) => row.dataset.active === "true")).toBe(2);
  expect(audio.getAttribute("src")).toBe(source);
  expect(audio.currentTime).toBe(8);
});

it("offers Undo for Clear Queue after leaving the queue page", async () => {
  const { user } = await start();
  await user.click(main().getByRole("button", { name: "Clear Queue" }));
  expect(names()).toEqual(["Second song"]);
  await user.click(within(screen.getByRole("navigation")).getByText("Home"));
  await user.click(screen.getByRole("button", { name: "Undo" }));
  await user.click(within(screen.getByRole("navigation")).getByText("Queue"));
  expect(names()).toEqual(["First song", "Second song", "First song", "Third song"]);
});

it("shuffles only the selected occurrences", async () => {
  const { api } = await start();
  await selectAndApply(api, { type: "shuffle-selection" }, [0, 2, 3]);
  await waitFor(() => expect(names().sort()).toEqual(["First song", "First song", "Third song"]));
});

it("keeps repeated paths when creating a playlist via mouse selection", async () => {
  const { user, api } = await start();
  api.showSongContextMenu.mockResolvedValueOnce({ type: "select-song" });
  fireEvent.contextMenu(queueRows()[0]);
  await waitFor(() => expect(document.querySelectorAll("[data-song-selected]")).toHaveLength(1));
  await user.click(queueRows()[2]);
  api.showBulkSongMenu.mockResolvedValueOnce({ type: "create-playlist" });
  fireEvent.contextMenu(queueRows()[2]);
  const dialog = await screen.findByRole("dialog", { name: "Create Playlist from Selection" });
  await user.type(within(dialog).getByRole("textbox"), "Two entries{Enter}");
  await waitFor(() =>
    expect(api.saveQueueAsPlaylist).toHaveBeenCalledWith("Two entries", [first.path, first.path]),
  );
  expect(names()).toHaveLength(4);
});

it("supports keyboard selection with the mouse entry turned off", async () => {
  const { api } = await start({ config: { showSongSelectMenu: false } });
  fireEvent.contextMenu(queueRows()[0]);
  expect(api.showSongContextMenu).toHaveBeenCalledExactlyOnceWith(first);
  fireEvent.click(queueRows()[0], { ctrlKey: true });
  fireEvent.click(queueRows()[3], { shiftKey: true });
  expect(document.querySelectorAll("[data-song-selected]")).toHaveLength(4);
  fireEvent.keyDown(document.body, { key: "Escape", code: "Escape" });
  expect(queueRows()).toHaveLength(4);
  expect(document.querySelectorAll("[data-song-selected]")).toHaveLength(0);
});

it("previews bulk tag edits and submits only the included files that will change", async () => {
  const { api, user } = await start();
  api.getBulkTagTracks.mockResolvedValue([
    { path: first.path, status: "ready", revision: "a", values: { album: "Original" } },
    { path: second.path, status: "ready", revision: "b", values: {} },
    { path: third.path, status: "unsupported" },
  ]);
  api.saveBulkTags.mockResolvedValue([{ path: second.path, status: "saved" }]);
  await selectAndApply(api, { type: "edit-tags" }, [0, 1, 2, 3]);
  const editor = within(await screen.findByRole("dialog", { name: "Edit Tags" }));
  await user.selectOptions(await editor.findByRole("combobox", { name: "Album action" }), "clear");
  await user.selectOptions(editor.getByRole("combobox", { name: "Album Artist action" }), "fill");
  await user.type(editor.getByRole("textbox", { name: "New album artist" }), "Various Artists");
  expect(api.getBulkTagTracks).toHaveBeenCalledWith([first.path, second.path, third.path]);
  expect(api.saveBulkTags).not.toHaveBeenCalled();
  await user.click(await editor.findByRole("checkbox", { name: "Include First song" }));
  await user.click(editor.getByRole("button", { name: "Apply changes" }));
  expect(api.saveBulkTags).toHaveBeenCalledExactlyOnceWith([{ path: second.path, revision: "b" }], {
    album: { mode: "clear" },
    albumArtist: { mode: "fill", value: "Various Artists" },
  });
});

it.each([true, false])("updates bulk favorites atomically (%s)", async (favorited) => {
  const { api } = await start();
  api.setFavorites.mockResolvedValueOnce(true);
  await selectAndApply(api, { type: "favorites", favorited }, [0, 2]);
  await waitFor(() =>
    expect(api.setFavorites).toHaveBeenCalledExactlyOnceWith([first.path, first.path], favorited),
  );
  expect(api.setFavorite).not.toHaveBeenCalled();
});

it("adds a selection to an existing playlist through the duplicate-aware API", async () => {
  const { api } = await start();
  await selectAndApply(api, { type: "add-playlist", playlistId: "mix" }, [0, 2]);
  await waitFor(() =>
    expect(api.addSongsToPlaylist).toHaveBeenCalledWith("mix", [first.path, first.path]),
  );
});

it("removes only the chosen occurrence from a sorted editable playlist", async () => {
  const paths = [first.path, second.path, first.path];
  const { user, api } = await renderApp({
    library,
    api: {
      getPlaylists: async () => [
        { id: "mix", name: "A mix", songs: paths, sortBy: "title", createdAt: "a", updatedAt: "a" },
      ],
      showBulkSongMenu: async () => ({ type: "remove-playlist" }),
      removePlaylistEntries: async () => true,
    },
  });
  await user.click(within(screen.getByRole("navigation")).getByText("Playlists"));
  await user.click(await main().findByText("A mix"));
  const repeated = await main().findAllByText("First song");
  fireEvent.click(repeated[1], { ctrlKey: true });
  fireEvent.contextMenu(repeated[1]);
  await waitFor(() => expect(api.removePlaylistEntries).toHaveBeenCalledWith("mix", paths, [2]));
});
