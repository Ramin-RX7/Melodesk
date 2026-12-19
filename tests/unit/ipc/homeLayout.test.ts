import { expect, it } from "vitest";
import type { Playlist, UserConfig } from "../../../src/renderer/types";
import { DEFAULT_HOME_SECTIONS } from "../../../src/types/homeLayout";
import { freshMain, seedUserData } from "../../helpers/main";

it("normalizes persisted Home preferences and prunes a deleted playlist pin", async () => {
  const electron = await freshMain();
  await seedUserData({
    "config.json": {
      homeSections: [
        { id: "statistics", visible: false },
        { id: "statistics", visible: true },
        { id: "obsolete", visible: true },
        { id: "recent", visible: "no" },
      ],
      pinnedPlaylistIds: ["__favorites__", "__favorites__", "../invalid", 42],
    },
  });
  const { setupPlaylistHandlers } = await import("../../../src/main/ipc/playlistHandlers");
  const { registerConfigHandlers } = await import("../../../src/main/ipc/configHandlers");
  setupPlaylistHandlers();
  registerConfigHandlers();
  const config = await electron.invoke<UserConfig>("get-config");
  expect(config.homeSections).toEqual([
    { id: "statistics", visible: false },
    ...DEFAULT_HOME_SECTIONS.filter(({ id }) => id !== "statistics"),
  ]);
  expect(config.pinnedPlaylistIds).toEqual(["__favorites__"]);
  const playlist = await electron.invoke<Playlist>("create-playlist", "Mix");
  await electron.invoke("update-config", { pinnedPlaylistIds: [playlist.id, "__favorites__"] });
  await electron.invoke("update-config", { homeSections: DEFAULT_HOME_SECTIONS });
  expect((await electron.invoke<UserConfig>("get-config")).pinnedPlaylistIds).toEqual([
    playlist.id,
    "__favorites__",
  ]);
  await electron.invoke("delete-playlist", playlist.id);
  expect(await electron.invoke<UserConfig>("get-config")).toMatchObject({
    homeSections: DEFAULT_HOME_SECTIONS,
    pinnedPlaylistIds: ["__favorites__"],
  });
});
