import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderApp } from "../../helpers/app";
import { setMedia } from "../../helpers/audio";
import { song, songs } from "../../helpers/songs";

const a = song({ title: "First" });
const b = song({ title: "Second" });
const c = song({ title: "Third" });
const library = [a, b, c];
const queueNav = () => within(screen.getByRole("navigation")).getByText("Queue");
const saveQueue = () => screen.getByRole("button", { name: "Save Queue as Playlist" });
const dialog = () => within(screen.getByRole("dialog", { name: "Save Queue as Playlist" }));
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-active]")];

describe("Save Queue as Playlist", () => {
  it.each(["normal", "shuffled", "custom"] as const)(
    "saves the entire %s order shown on the Queue page",
    async (order) => {
      const shuffled = order !== "normal";
      const normalPaths = [a.path, b.path, a.path, c.path];
      const shuffledPaths = [c.path, a.path, b.path, a.path];
      const { user, api, audio } = await renderApp({
        library,
        config: { restoreSession: true },
        session: {
          currentTrackPath: b.path,
          queue: normalPaths,
          shuffledQueue: shuffledPaths,
          isShuffle: shuffled,
          currentIndex: shuffled ? 2 : 1,
        },
      });
      await user.click(queueNav());
      await waitFor(() => expect(rows()).toHaveLength(4));
      if (order === "custom") {
        fireEvent.dragStart(rows()[3].parentElement!);
        fireEvent.dragEnter(rows()[0].parentElement!);
        fireEvent.drop(rows()[0].parentElement!, { dataTransfer: { files: [] } });
      }
      const expected =
        order === "custom"
          ? [a.path, c.path, a.path, b.path]
          : shuffled
            ? shuffledPaths
            : normalPaths;

      setMedia(audio, { duration: 200, currentTime: 42, paused: false });
      const source = audio.getAttribute("src");
      const queueBefore = rows().map(({ textContent }) => textContent);
      await user.click(saveQueue());
      const form = dialog();
      expect(form.getByRole("button", { name: "Save Playlist" })).toBeDisabled();
      await user.type(form.getByRole("textbox", { name: "Playlist name" }), "  My Queue {Enter}");
      await waitFor(() =>
        expect(api.saveQueueAsPlaylist).toHaveBeenCalledExactlyOnceWith("My Queue", expected),
      );
      expect(await screen.findByText('Saved "My Queue" to Playlists.')).toBeInTheDocument();
      expect(rows().map(({ textContent }) => textContent)).toEqual(queueBefore);
      expect(audio.getAttribute("src")).toBe(source);
      expect(audio.currentTime).toBe(42);

      await user.click(within(screen.getByRole("navigation")).getByText("Playlists"));
      expect(await screen.findByText("My Queue")).toBeInTheDocument();
    },
  );

  it("captures offscreen entries too, and keeps the draft for a retry when eligibility or saving fails", async () => {
    const tracks = songs(35);
    const { user, api } = await renderApp({
      library: tracks,
      config: { restoreSession: true },
      session: { queue: tracks.map(({ path }) => path), currentTrackPath: tracks[0].path },
    });
    await user.click(queueNav());
    await waitFor(() => expect(saveQueue()).toBeEnabled());
    expect(rows().length).toBeLessThan(tracks.length);
    const unavailable = tracks.at(-1)!.path;
    api.saveQueueAsPlaylist
      .mockResolvedValueOnce({ status: "library-changed", unavailablePaths: [unavailable] })
      .mockResolvedValueOnce({ status: "write-failed" });
    await user.click(saveQueue());
    const form = dialog();
    const name = form.getByRole("textbox", { name: "Playlist name" });
    await user.type(name, "Long queue{Enter}");
    expect(api.saveQueueAsPlaylist).toHaveBeenNthCalledWith(
      1,
      "Long queue",
      tracks.map(({ path }) => path),
    );
    expect(await form.findByText(/1 track will be skipped/)).toBeInTheDocument();
    expect(name).toHaveValue("Long queue");
    await user.click(form.getByRole("button", { name: "Save Playlist" }));
    expect(await form.findByRole("alert")).toHaveTextContent("couldn't be saved");
    expect(api.saveQueueAsPlaylist).toHaveBeenNthCalledWith(
      2,
      "Long queue",
      tracks.slice(0, -1).map(({ path }) => path),
    );
    expect(name).toHaveValue("Long queue");
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.saveQueueAsPlaylist).toHaveBeenCalledTimes(2);
  });

  it("previews skipped tracks and disables saving when all entries are outside the current library", async () => {
    const { user, api } = await renderApp({
      library,
      config: { restoreSession: true },
      session: { queue: [a.path, b.path], currentTrackPath: a.path },
    });
    await user.click(queueNav());
    await waitFor(() => expect(saveQueue()).toBeEnabled());
    act(() => api.emit.libraryUpdated([b, c]));
    await user.click(saveQueue());
    expect(dialog().getByText(/1 track to save.*1 track will be skipped/)).toBeInTheDocument();
    await user.click(dialog().getByRole("button", { name: "Cancel" }));
    act(() => api.emit.libraryUpdated([c]));
    await user.click(saveQueue());
    expect(dialog().getByText(/0 tracks to save.*2 tracks will be skipped/)).toBeInTheDocument();
    await user.type(dialog().getByRole("textbox"), "Empty");
    expect(dialog().getByRole("button", { name: "Save Playlist" })).toBeDisabled();
    expect(api.saveQueueAsPlaylist).not.toHaveBeenCalled();
  });
});
