import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { readLibraryHealth } from "../../../src/renderer/components/LibraryHealth/libraryHealth.utils";
import { renderApp } from "../../helpers/app";
import { song } from "../../helpers/songs";

const first = {
  ...song({ title: "First song", artist: "The Artist", duration: 30, fileSize: 10 }),
  mtime: 12,
};
const second = {
  ...song({
    title: " first SONG ",
    artist: "the artist",
    duration: 30.1,
    album: "Album",
    fileSize: 10,
  }),
  mtime: 13,
};
const third = song({ title: "Third song", artist: " ", album: "Album" });
const main = () => within(screen.getByRole("main"));

async function openHealth(options: Parameters<typeof renderApp>[0] = {}) {
  const app = await renderApp({ library: [first, second, third], ...options });
  await app.user.click(within(screen.getByRole("navigation")).getByText("Library"));
  await app.user.click(main().getByRole("button", { name: "Library Health" }));
  return app;
}

it("uses the album minimum and counts standalone or whitespace-only tags as empty", () => {
  const loneAlbum = song({ title: "Lone album track", artist: "Performer", album: "Lone album" });
  const missingTitle = song({ title: " ", artist: "Performer", album: " " });
  const health = readLibraryHealth([first, second, third, loneAlbum, missingTitle], {}, 2);
  expect(health.missingAlbums).toEqual([["Album", 2]]);
  expect(health.missingTags).toEqual([
    { track: first, fields: ["album"] },
    { track: third, fields: ["artist"] },
    { track: missingTitle, fields: ["title", "album"] },
  ]);
});

it("opens the bulk tag editor with selected issues and restores the active filter from Song Details", async () => {
  const { api, user } = await openHealth({
    api: { showBulkSongMenu: async () => ({ type: "edit-tags" }) },
  });
  await user.click(main().getByRole("button", { name: /Empty tags/ }));
  const firstRow = await main().findByText("First song");
  const thirdRow = await main().findByText("Third song");
  fireEvent.click(firstRow, { ctrlKey: true });
  fireEvent.click(thirdRow, { ctrlKey: true });
  fireEvent.contextMenu(thirdRow);
  await screen.findByRole("dialog", { name: "Edit Tags" });
  expect(api.getBulkTagTracks).toHaveBeenCalledWith([first.path, third.path]);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(main().getByRole("button", { name: "Album" }));
  await user.click(main().getByRole("button", { name: "Song details" }));
  await user.click(main().getByRole("button", { name: "Back" }));
  expect(main().getByRole("button", { name: "Album" })).toHaveAttribute("aria-pressed", "true");
  expect(main().queryByText("Third song")).toBeNull();
});

it("shows album overrides separately and drops exact matches after a library update", async () => {
  const { api, user } = await openHealth({
    config: { minSongsForAlbum: 2 },
    api: {
      getAlbumCovers: async () => ({ Album: "override.png" }),
      scanDuplicateFiles: async () => ({
        status: "done",
        skipped: 0,
        groups: [
          [
            { path: first.path, mtime: 12, size: 10 },
            { path: second.path, mtime: 13, size: 10 },
          ],
        ],
      }),
    },
  });
  await waitFor(() =>
    expect(main().getByText("Albums without a display cover (0)")).toBeInTheDocument(),
  );
  expect(main().getByText("Tracks without embedded art (3)")).toBeInTheDocument();
  await user.click(main().getByRole("button", { name: /Duplicates/ }));
  expect(main().getByText("First song · 2 files")).toBeInTheDocument();
  await user.click(main().getByRole("button", { name: "Check for identical files" }));
  expect(await main().findByText("First song · 2 files")).toBeInTheDocument();
  act(() => api.emit.libraryUpdated([first, { ...second, mtime: 14 }, third]));
  expect(await main().findByText("No identical files found.")).toBeInTheDocument();
});

it("sends the reviewed playlist snapshot and exact selected occurrence for cleanup", async () => {
  const paths = ["/missing.mp3", first.path, "/missing.mp3", "/offline.mp3"];
  const playlist = {
    id: "mix",
    name: "Mix",
    songs: paths,
    entries: [
      { path: paths[0], index: 0, offline: false },
      { path: paths[2], index: 2, offline: false },
      { path: paths[3], index: 3, offline: true },
    ],
  };
  const { api, user } = await openHealth({
    api: { getUnavailablePlaylistEntries: async () => [playlist] },
  });
  await user.click(main().getByRole("button", { name: /Unavailable playlists/ }));
  const entries = await main().findAllByRole("checkbox");
  expect(entries[2]).toBeDisabled();
  await user.click(entries[1]);
  await user.click(main().getByRole("button", { name: "Remove selected (1)" }));
  await waitFor(() =>
    expect(api.removeUnavailablePlaylistEntries).toHaveBeenCalledWith("mix", paths, [2]),
  );
});
