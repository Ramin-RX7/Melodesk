import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { SongDetailsView } from "../../../src/renderer/components/SongDetailsView";
import { PlaybackTransport } from "../../../src/hooks/playbackTransport";
import type { LyricsPlayback } from "../../../src/renderer/components/TimedLyrics";
import { FileItem, LyricsFetchResult } from "../../../src/renderer/types";
import { fakeApi, installApi } from "../../helpers/api";
import { song } from "../../helpers/songs";

const mp3 = song({
  path: "C:\\Music\\hello.mp3",
  title: "Hello",
  artist: "Adele",
  artists: ["Adele", "Guest"],
  album: "25",
  genre: ["Pop", "Soul"],
  year: 2015,
});
const flac = song({ path: "C:\\Music\\track.flac", title: "Lossless" });

const renderDetails = (track: FileItem = mp3, lyricsPlayback?: LyricsPlayback) => {
  const handlers = { onTrackUpdated: vi.fn(), notify: vi.fn() };
  const view = (currentTrack: FileItem) => (
    <SongDetailsView
      currentTrack={currentTrack}
      themeColor="#000"
      onBack={vi.fn()}
      onNavigate={vi.fn()}
      lyricsPlayback={lyricsPlayback}
      {...handlers}
    />
  );
  const { rerender } = render(view(track));
  return {
    user: userEvent.setup(),
    ...handlers,
    showTrack: (next: FileItem) => rerender(view(next)),
  };
};

const startEditing = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: /edit tags/i }));
const editing = () => screen.queryByRole("heading", { name: "Edit Metadata" });

describe("editing tags", () => {
  it("only MP3 and MP4 files can be edited; others get a message instead", async () => {
    const { user, notify } = renderDetails(flac);
    await startEditing(user);
    expect(notify).toHaveBeenCalledWith({
      level: "info",
      message: "Editing tags is only supported for MP3 and MP4 files for now.",
    });
    expect(editing()).toBeNull();
  });

  it("saves the edited tags, re-reads the song and leaves edit mode", async () => {
    const updated = { ...mp3, metadata: { ...mp3.metadata, title: "Hello (Remix)" } };
    installApi({ getMetadata: async () => updated });
    const { user, onTrackUpdated, notify } = renderDetails();
    await startEditing(user);
    await user.type(screen.getByLabelText("Title"), " (Remix)");
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(fakeApi().writeMetadata).toHaveBeenCalledWith(mp3.path, {
      title: "Hello (Remix)",
      artist: "Adele, Guest",
      album: "25",
      genre: "Pop, Soul",
      year: "2015",
    });
    await waitFor(() => expect(onTrackUpdated).toHaveBeenCalledWith(updated));
    expect(editing()).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("tells the user when the file couldn't be written, and stays in edit mode", async () => {
    installApi({ writeMetadata: async () => false });
    const { user, notify, onTrackUpdated } = renderDetails();
    await startEditing(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ level: "error" })),
    );
    expect(onTrackUpdated).not.toHaveBeenCalled();
    expect(editing()).not.toBeNull();
  });

  it("tells the user when saving failed unexpectedly", async () => {
    installApi({ writeMetadata: async () => Promise.reject(new Error("boom")) });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { user, notify } = renderDetails();
    await startEditing(user);
    await user.click(screen.getByRole("button", { name: /save/i }));
    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith(expect.objectContaining({ level: "error" })),
    );
  });
});

describe("Search Web", () => {
  const searchedFor = () =>
    decodeURIComponent(fakeApi().openExternalUrl.mock.calls[0][0].split("?q=")[1]);

  it("searches the web with the song's artists and title", async () => {
    const { user } = renderDetails();
    await user.click(screen.getByRole("button", { name: /show lyrics/i }));
    await user.click(screen.getByRole("button", { name: /search web/i }));
    expect(searchedFor()).toBe("Adele Guest Hello lyrics");
  });

  it("uses the file name, and no 'undefined', for a song without tags", async () => {
    const untagged = song({
      path: "C:\\Music\\demo take.mp3",
      title: undefined,
      artists: undefined,
    });
    const { user } = renderDetails(untagged);
    await user.click(screen.getByRole("button", { name: /show lyrics/i }));
    await user.click(screen.getByRole("button", { name: /search web/i }));
    expect(searchedFor()).toBe("demo take lyrics");
  });
});

describe("embedded lyrics", () => {
  const ready = { status: "ready", revision: "revision", lyrics: "Original lyrics" } as const;
  const updated = { ...mp3, metadata: { ...mp3.metadata, lyrics: "My new lyrics" } };
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(screen.getByRole("button", { name: /show lyrics/i }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Fetch Lyrics" })).toBeEnabled());
  };

  it("prefers synced lyrics and allows following to be switched off", async () => {
    const syncedLyrics = [
      { atMs: 2000, text: "First line" },
      { atMs: 4500, text: "Next line" },
    ];
    installApi({ getLyricsState: async () => ({ ...ready, syncedLyrics }) });
    const audio = document.createElement("audio");
    const transport = new PlaybackTransport({ current: audio });
    const seek = vi.fn();
    const { user } = renderDetails(mp3, { transport, seek });
    await open(user);
    expect(screen.getByRole("switch", { name: "Follow song" })).toBeChecked();
    const first = screen.getByRole("button", { name: "First line" });
    expect(first).not.toHaveAttribute("aria-current");
    act(() => {
      audio.currentTime = 3;
      transport.events.dispatchEvent(new Event("seeked"));
    });
    expect(first).toHaveAttribute("aria-current", "true");
    await user.click(screen.getByRole("button", { name: "Next line" }));
    expect(seek).toHaveBeenCalledWith(4.5);
    await user.click(screen.getByRole("switch", { name: "Follow song" }));
    expect(screen.getByRole("switch")).not.toBeChecked();
    expect(screen.queryByText(ready.lyrics)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Close lyrics" }));
    await open(user);
    expect(screen.getByRole("switch", { name: "Follow song" })).toBeChecked();
  });

  it("validates pasted LRC, previews it, and asks before replacing synced lyrics", async () => {
    const syncedLyrics = [{ atMs: 2000, text: "First line" }];
    installApi({
      getLyricsState: async () => ({ ...ready, syncedLyrics }),
      saveSyncedLyrics: async () => ({ status: "saved", track: updated, synced: true }),
    });
    const { user } = renderDetails();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Paste LRC" }));
    const field = screen.getByRole("textbox", { name: "LRC text" });
    await user.type(field, "Untimed text");
    await user.click(screen.getByRole("button", { name: "Preview LRC" }));
    expect(screen.getByText(/UTF-8 LRC/)).toBeInTheDocument();
    expect(fakeApi().saveSyncedLyrics).not.toHaveBeenCalled();
    await user.clear(field);
    await user.paste("[00:05.15]Replacement");
    await user.click(screen.getByRole("button", { name: "Preview LRC" }));
    expect(screen.getByText("Replacement")).toBeInTheDocument();
    expect(fakeApi().saveSyncedLyrics).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Replace Synced Lyrics" }));
    expect(fakeApi().saveSyncedLyrics).toHaveBeenCalledWith(
      mp3.path,
      ready.revision,
      [{ atMs: 5150, text: "Replacement" }],
      undefined,
    );
  });

  it("keeps a failed manual draft and saves it when the user retries", async () => {
    const save = vi
      .fn<Window["api"]["saveLyrics"]>()
      .mockResolvedValueOnce({ status: "write-failed" })
      .mockResolvedValueOnce({ status: "saved", track: updated });
    installApi({ getLyricsState: async () => ready, saveLyrics: save });
    const { user, onTrackUpdated } = renderDetails();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Edit Lyrics" }));
    const field = screen.getByRole("textbox", { name: "Lyrics text" });
    expect(field).toHaveValue(ready.lyrics);
    await user.clear(field);
    await user.type(field, "My new lyrics");
    const saveButton = screen.getByRole("button", { name: "Save Lyrics" });
    await user.click(saveButton);
    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(mp3.path, ready.revision, "My new lyrics"),
    );
    expect(field).toHaveValue("My new lyrics");
    await user.click(saveButton);
    await waitFor(() => expect(onTrackUpdated).toHaveBeenCalledWith(updated));
  });

  it("puts a selected match in the editor and saves only when asked", async () => {
    installApi({
      getLyricsState: async () => ready,
      fetchLyrics: async () => ({
        status: "review",
        candidates: [
          {
            id: 1,
            title: "Hello (Live)",
            artist: "Adele",
            album: "",
            duration: 300,
            text: "My new lyrics",
          },
        ],
      }),
      saveLyrics: async () => ({ status: "saved", track: updated }),
    });
    const { user } = renderDetails();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Fetch Lyrics" }));
    await user.click(await screen.findByRole("button", { name: /hello \(live\)/i }));
    expect(screen.getByRole("textbox", { name: "Lyrics text" })).toHaveValue("My new lyrics");
    expect(fakeApi().saveLyrics).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save Lyrics" }));
    expect(fakeApi().saveLyrics).toHaveBeenCalledWith(mp3.path, ready.revision, "My new lyrics");
  });

  it("ignores the result of fetching lyrics when the user switches songs", async () => {
    let finish!: (value: LyricsFetchResult) => void;
    installApi({
      getLyricsState: async () => ready,
      fetchLyrics: () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    });
    const { user, onTrackUpdated, showTrack } = renderDetails();
    await open(user);
    await user.click(screen.getByRole("button", { name: "Fetch Lyrics" }));
    showTrack({ ...mp3, path: "C:\\Music\\different.mp3", name: "different.mp3" });
    await act(async () => finish({ status: "saved", track: updated }));
    expect(onTrackUpdated).not.toHaveBeenCalled();
    await open(user);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
