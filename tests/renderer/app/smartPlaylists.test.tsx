import { screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { renderApp } from "../../helpers/app";
import { song } from "../../helpers/songs";

it("creates a smart playlist from a rule preview and copies its saved songs", async () => {
  const first = song({ title: "First song" });
  const offline = "/offline/song.mp3";
  const { api, user } = await renderApp({
    library: [first],
    api: {
      previewSmartPlaylist: async () => ({
        paths: [first.path],
        count: 1,
        total: 1,
        missingSources: [],
      }),
      saveSmartPlaylist: async (name, definition) => ({
        id: "smart",
        name,
        songs: [first.path, offline],
        createdAt: "a",
        updatedAt: "a",
        smart: {
          definition,
          entries: [
            { id: "one", path: first.path },
            { id: "two", path: offline },
          ],
          lastUpdated: Date.now(),
          status: "ready",
        },
      }),
    },
  });
  await user.click(within(screen.getByRole("navigation")).getByText("Playlists"));
  await user.click(screen.getByRole("button", { name: "New Playlist" }));
  const dialog = () => within(screen.getByRole("dialog", { name: "Create New Playlist" }));
  await user.type(dialog().getByRole("textbox", { name: "Playlist name" }), "My recent songs");
  await user.click(dialog().getByRole("checkbox", { name: "Smart playlist" }));
  await user.click(await screen.findByText("Start from a preset"));
  await user.click(dialog().getByRole("button", { name: "Played in the last 3 days" }));
  expect(await dialog().findByText("First song")).toBeInTheDocument();
  await user.click(dialog().getByRole("button", { name: "Save Smart Playlist" }));
  expect(api.saveSmartPlaylist).toHaveBeenCalledWith(
    "My recent songs",
    expect.objectContaining({
      group: { mode: "all", rules: [{ field: "lastPlayed", operator: "within", value: 3 }] },
    }),
    undefined,
  );
  expect(await screen.findByText(/Last updated/)).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Add Songs" })).toBeNull();
  await user.click(screen.getByRole("button", { name: "Copy to Regular Playlist" }));
  const copy = within(screen.getByRole("dialog", { name: "Copy to Regular Playlist" }));
  expect(copy.getByText("2 saved tracks, including 1 unavailable.")).toBeInTheDocument();
  await user.click(copy.getByRole("button", { name: "Copy" }));
  expect(api.copySmartPlaylist).toHaveBeenCalledWith("smart", "My recent songs Copy");
});

it("focuses missing required fields and accepts several artists in one rule", async () => {
  const { api, user } = await renderApp();
  await user.click(within(screen.getByRole("navigation")).getByText("Playlists"));
  await user.click(screen.getByRole("button", { name: "New Playlist" }));
  await user.click(screen.getByRole("checkbox", { name: "Smart playlist" }));
  const save = await screen.findByRole("button", { name: "Save Smart Playlist" });
  const dialog = within(screen.getByRole("dialog"));
  const name = dialog.getByRole("textbox", { name: "Playlist name" });
  await user.click(save);
  expect(name).toHaveFocus();
  expect(dialog.getByText("Enter a playlist name.")).toBeInTheDocument();
  await user.type(name, "A few artists");
  await user.click(save);
  await waitFor(() => expect(dialog.getByRole("textbox", { name: "Value" })).toHaveFocus());
  const field = dialog.getByRole("combobox", { name: "Song detail" });
  expect(
    within(field).queryByRole("option", {
      name: /BPM|Bitrate|File size|Track Number|Embedded artwork|Lyrics|File format/,
    }),
  ).toBeNull();
  await user.selectOptions(field, "artist");
  const values = dialog.getByRole("combobox", { name: "Values" });
  await user.type(values, "Alice{Enter}Bob, Jr.{Enter}");
  expect(dialog.getByRole("button", { name: "Remove Bob, Jr." })).toBeInTheDocument();
  await user.click(save);
  expect(api.saveSmartPlaylist).toHaveBeenCalledWith(
    "A few artists",
    expect.objectContaining({
      group: {
        mode: "all",
        rules: [{ field: "artist", operator: "oneOf", values: ["Alice", "Bob, Jr."] }],
      },
    }),
    undefined,
  );
});

it("describes the selected year comparison and uses the playlist name in membership rules", async () => {
  const { user } = await renderApp({
    api: {
      getSmartPlaylistChoices: async () => ({ playlist: [{ value: "mix", label: "MyPlaylist" }] }),
    },
  });
  await user.click(within(screen.getByRole("navigation")).getByText("Playlists"));
  await user.click(screen.getByRole("button", { name: "New Playlist" }));
  await user.click(screen.getByRole("checkbox", { name: "Smart playlist" }));
  const field = await screen.findByRole("combobox", { name: "Song detail" });
  await user.selectOptions(field, "year");
  const condition = screen.getByRole("combobox", { name: "Condition" });
  await user.selectOptions(condition, "atLeast");
  await user.type(screen.getByRole("spinbutton", { name: "Value" }), "2026");
  expect(screen.getByText("Songs released in 2026 or later.")).toBeInTheDocument();
  await user.selectOptions(condition, "more");
  expect(screen.getByText("Songs released after 2026.")).toBeInTheDocument();
  await user.selectOptions(field, "playlist");
  await user.selectOptions(screen.getByRole("combobox", { name: "Value" }), "mix");
  expect(screen.getByText("Songs in the “MyPlaylist” playlist.")).toBeInTheDocument();
});
