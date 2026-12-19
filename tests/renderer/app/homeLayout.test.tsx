import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "vitest";
import type { Playlist } from "../../../src/renderer/types";
import homeStyles from "../../../src/renderer/components/HomeView/HomeView.module.css";
import { renderApp } from "../../helpers/app";
import { song } from "../../helpers/songs";

const main = () => within(screen.getByRole("main"));
const go = (tab: string) => within(screen.getByRole("navigation")).getByText(tab);
const makePlaylist = (id: string, name: string, songs: string[] = []): Playlist => ({
  id,
  name,
  songs,
  createdAt: "a",
  updatedAt: "a",
});

it("pins regular, smart and built-in playlists from cards and details, and opens a pin with Back", async () => {
  const track = song({ title: "Test song" });
  const regular = makePlaylist("regular", "Regular mix", [track.path]);
  const smart = {
    ...makePlaylist("smart", "Smart mix", [track.path]),
    smart: {
      definition: { version: 1, group: { mode: "all", rules: [] }, sort: [] },
      entries: [],
      lastUpdated: Date.now(),
      status: "ready",
    },
  } satisfies Playlist;
  let catalog = [regular, smart];
  const { user, api } = await renderApp({
    library: [track],
    api: { getPlaylists: async () => catalog },
  });
  await user.click(go("Playlists"));
  await user.click(await main().findByRole("button", { name: "Pin Regular mix to Home" }));
  expect(main().getByRole("button", { name: "Unpin Regular mix from Home" })).toBeVisible();
  await user.click(main().getByText("Smart mix"));
  await user.click(main().getByRole("button", { name: "Pin to Home" }));
  await user.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Go back" }));
  await user.click(main().getByRole("button", { name: "Pin Favorites to Home" }));
  await user.click(go("Home"));
  const pins = () =>
    within(main().getByRole("heading", { name: "Pinned Playlists" }).closest("section")!);
  await waitFor(() =>
    expect(
      pins()
        .getAllByRole("button")
        .map(({ textContent }) => textContent),
    ).toEqual(["Regular mix1 song", "Smart mix1 song", "Favorites0 songs"]),
  );
  catalog = [{ ...regular, name: "Renamed mix" }, smart];
  act(() => api.emit.playlistsChanged());
  const scroller = () => document.querySelector<HTMLElement>(`.${homeStyles.scrollArea}`)!;
  scroller().scrollTop = 90;
  await user.click(await pins().findByRole("button", { name: /Renamed mix/ }));
  expect(await main().findByRole("heading", { name: "Renamed mix" })).toBeInTheDocument();
  await user.click(within(screen.getByRole("navigation")).getByRole("button", { name: "Go back" }));
  expect(pins().getByRole("button", { name: /Renamed mix/ })).toBeInTheDocument();
  await waitFor(() => expect(scroller().scrollTop).toBe(90));
});

it("reorders and hides sections immediately, and resets the layout independently of pin order", async () => {
  const { user, api } = await renderApp({
    config: { pinnedPlaylistIds: ["__favorites__", "regular"] },
    api: { getPlaylists: async () => [makePlaylist("regular", "Mix")] },
  });
  await user.click(go("Home"));
  await user.click(main().getByRole("button", { name: "Customize Home" }));
  const dialog = within(screen.getByRole("dialog", { name: "Customize Home" }));
  await user.click(dialog.getByRole("checkbox", { name: "Recently Played" }));
  expect(main().queryByRole("heading", { name: "Recently Played" })).toBeNull();
  const move = dialog.getByRole("button", { name: "Move Statistics up" });
  move.focus();
  await user.keyboard("{Enter}");
  const headingNames = () =>
    within(document.querySelector<HTMLElement>(`.${homeStyles.scrollArea}`)!)
      .getAllByRole("heading", { level: 3 })
      .map((node) => node.textContent);
  expect(headingNames().slice(-2)).toEqual(["Statistics", "Never Played"]);
  await user.click(await dialog.findByRole("button", { name: "Move Mix up" }));
  expect(api.updateConfig).toHaveBeenLastCalledWith({
    pinnedPlaylistIds: ["regular", "__favorites__"],
  });
  await user.click(dialog.getByRole("button", { name: "Reset layout" }));
  expect(headingNames()).toEqual([
    "Pinned Playlists",
    "Recently Played",
    "Most Played",
    "Most Popular Artists",
    "Never Played",
    "Statistics",
  ]);
  const pinned = within(dialog.getByRole("list", { name: "Pinned playlist order" }));
  expect(pinned.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
    "Mix",
    "Favorites",
  ]);
});
