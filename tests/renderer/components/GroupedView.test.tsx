import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { GroupedView } from "../../../src/renderer/components/GroupedView/GroupedView";
import { DEFAULT_ARTIST_DETAIL } from "../../../src/renderer/components/GroupedView/types";
import { ArtistInfo, FileItem, UserConfig } from "../../../src/renderer/types";
import { normalizeGenre } from "../../../src/utils/metadata";
import { fakeApi, installApi } from "../../helpers/api";
import { makeConfig, song } from "../../helpers/songs";

const library: FileItem[] = [
  song({ title: "Hello", artists: ["Adele"] }),
  song({ title: "Skyfall", artists: ["Adele"] }),
  song({ title: "Duet", artists: ["Adele", "Bono"] }),
  song({ title: "One", artists: ["Bono"] }),
];

const makeProps = (config: Partial<UserConfig> = {}) => ({
  type: "artist" as const,
  allTracks: library,
  searchQuery: "",
  sortBy: "alphabet" as const,
  sortDescending: false,
  artistDetail: DEFAULT_ARTIST_DETAIL,
  onArtistDetailChange: vi.fn(),
  config: makeConfig(config),
  themeColor: "#000",
  onGroupSelect: vi.fn(),
  onGoBack: vi.fn(),
  setSearchQuery: vi.fn(),
  setSortBy: vi.fn(),
  setSortDescending: vi.fn(),
  normalizeGenre,
  handleFileSelect: vi.fn(),
});

const renderArtist = (name: string, config: Partial<UserConfig> = {}) => {
  const props = makeProps(config);
  const user = userEvent.setup();
  const view = render(<GroupedView {...props} selectedGroup={{ type: "artist", name }} />);
  return { user, props, ...view };
};

const withInfo = (info: Record<string, ArtistInfo>) =>
  installApi({ getArtistInfo: async (name) => info[name] ?? { name } });
const bioBox = () => screen.getByPlaceholderText("Write a biography for this artist...");

describe("a group's page", () => {
  it("a double-click plays a song with the group's songs as the queue", async () => {
    const { user, props } = renderArtist("Adele");
    await user.click(screen.getByText("Hello"));
    expect(props.handleFileSelect).not.toHaveBeenCalled();
    await user.dblClick(screen.getByText("Hello"));
    expect(props.handleFileSelect).toHaveBeenCalledWith(library[0], [
      library[2],
      library[0],
      library[1],
    ]);
  });

  it("plays on a single click when double-click to play is off", async () => {
    const { user, props } = renderArtist("Adele", { doubleClickToPlay: false });
    await user.click(screen.getByText("Skyfall"));
    expect(props.handleFileSelect).toHaveBeenCalledWith(library[1], expect.any(Array));
  });
});

describe("an artist's albums", () => {
  const first = song({ title: "Opening", artists: ["Adele"], album: "Record", trackNumber: 1 });
  const second = song({
    title: "Ending",
    artists: ["Adele", "Bono"],
    album: "Record",
    trackNumber: 2,
  });
  const collaboration = song({
    title: "Guest Song",
    artists: ["Adele", "Bono"],
    album: "Collection",
  });
  const otherArtist = song({ title: "Exclusive", artists: ["Bono"], album: "Collection" });
  const single = song({ title: "Single Song", artists: ["Adele"], album: "Single" });

  it("uses the library threshold and queues only visible songs from the selected section", async () => {
    const user = userEvent.setup();
    const props = {
      ...makeProps({ minSongsForAlbum: 2 }),
      allTracks: [first, second, collaboration, otherArtist, single],
      artistDetail: { ...DEFAULT_ARTIST_DETAIL, view: "albums" as const },
      selectedGroup: { type: "artist" as const, name: "Adele" },
      handleShufflePlay: vi.fn(),
      onContextMenu: vi.fn(),
    };
    const { rerender } = render(<GroupedView {...props} />);
    expect(screen.getByText("4 songs · 2 albums")).toBeInTheDocument();
    await user.dblClick(screen.getByText("Ending"));
    expect(props.handleFileSelect).toHaveBeenLastCalledWith(second, [first, second]);
    fireEvent.click(screen.getByText("Guest Song"), { ctrlKey: true });
    fireEvent.click(screen.getByText("Ending"), { shiftKey: true });
    fireEvent.contextMenu(screen.getByText("Ending"));
    expect(
      props.onContextMenu.mock.lastCall?.[2].rows.map((row: { track: FileItem }) => row.track),
    ).toEqual([collaboration, first, second]);

    rerender(<GroupedView {...props} searchQuery="ending" />);
    expect(screen.getByText("4 songs · 2 albums")).toBeInTheDocument();
    await user.dblClick(screen.getByText("Ending"));
    expect(props.handleFileSelect).toHaveBeenLastCalledWith(second, [second]);
    await user.click(screen.getByRole("button", { name: "Shuffle Play" }));
    expect(props.handleShufflePlay).toHaveBeenLastCalledWith([second]);

    rerender(<GroupedView {...props} config={makeConfig({ minSongsForAlbum: 3 })} />);
    expect(screen.getByText("4 songs · 0 albums")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Record" })).toBeNull();
    await user.dblClick(screen.getByText("Single Song"));
    expect(props.handleFileSelect).toHaveBeenLastCalledWith(single, [
      second,
      collaboration,
      first,
      single,
    ]);
  });
});

describe("an artist's bio and picture", () => {
  it("saves an edited bio; Cancel discards the draft", async () => {
    withInfo({ Adele: { name: "Adele", bio: "Singer." } });
    const { user } = renderArtist("Adele");
    await user.click(await screen.findByRole("button", { name: /edit bio/i }));
    await user.type(bioBox(), " Draft");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fakeApi().updateArtistInfo).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /edit bio/i }));
    expect(bioBox()).toHaveValue("Singer.");
    await user.clear(bioBox());
    await user.type(bioBox(), "British singer.");
    await user.click(screen.getByRole("button", { name: /save/i }));
    expect(fakeApi().updateArtistInfo).toHaveBeenCalledWith("Adele", { bio: "British singer." });
  });

  it("a draft is discarded when another artist opens, never saved onto it", async () => {
    withInfo({ Adele: { name: "Adele", bio: "Singer." }, Bono: { name: "Bono", bio: "U2." } });
    const { user, props, rerender } = renderArtist("Adele");
    await user.click(await screen.findByRole("button", { name: /edit bio/i }));
    await user.type(bioBox(), " Draft");

    rerender(<GroupedView {...props} selectedGroup={{ type: "artist", name: "Bono" }} />);
    expect(await screen.findByText("U2.")).toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Write a biography for this artist...")).toBeNull();
    expect(fakeApi().updateArtistInfo).not.toHaveBeenCalled();
  });

  it("ignores the info of an artist that was already left", async () => {
    let answerAdele!: (info: ArtistInfo) => void;
    installApi({
      getArtistInfo: (name) =>
        name === "Adele"
          ? new Promise((resolve) => (answerAdele = resolve))
          : Promise.resolve({ name, bio: "U2." }),
    });
    const { props, rerender } = renderArtist("Adele");
    rerender(<GroupedView {...props} selectedGroup={{ type: "artist", name: "Bono" }} />);
    expect(await screen.findByText("U2.")).toBeInTheDocument();
    await act(async () => answerAdele({ name: "Adele", bio: "Singer." }));
    expect(screen.queryByText("Singer.")).toBeNull();
  });

  it("changes the picture through the image picker; cancelling changes nothing", async () => {
    withInfo({});
    const { user } = renderArtist("Bono");
    await user.click(await screen.findByRole("button", { name: "Change Photo" }));
    await user.click(screen.getByRole("button", { name: "Choose photo" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fakeApi().setArtistPicture).not.toHaveBeenCalled();

    fakeApi().selectArtistImage.mockResolvedValue("C:\\art\\new.png");
    await user.click(screen.getByRole("button", { name: "Change Photo" }));
    await user.click(screen.getByRole("button", { name: "Choose photo" }));
    fireEvent.load(await screen.findByRole("img", { name: "New artist picture preview" }));
    await user.click(screen.getByRole("button", { name: "Save photo" }));
    await waitFor(() =>
      expect(fakeApi().setArtistPicture).toHaveBeenCalledWith("Bono", "C:\\art\\new.png"),
    );
  });
});

it.each(["artist", "album"] as const)(
  "separates music videos on a %s page and searches their filenames",
  async (type) => {
    const video = song({
      title: "Live performance",
      path: "C:/Music/Concert.MP4",
      hasVideo: true,
      album: "Record",
      artists: ["Alpha", "Guest"],
    });
    const audio = song({ title: "Studio version", album: "Record", artists: ["Guest"] });
    const props = {
      ...makeProps(),
      type,
      selectedGroup: { type, name: type === "artist" ? "Guest" : "Record" },
      allTracks: [audio, video],
    };
    const { rerender } = render(<GroupedView {...props} />);
    expect(screen.queryByText("Live performance")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Music Videos" }));
    expect(props.onArtistDetailChange).toHaveBeenCalledWith(
      expect.objectContaining({ view: "videos" }),
    );
    rerender(
      <GroupedView
        {...props}
        artistDetail={{ ...DEFAULT_ARTIST_DETAIL, view: "videos" }}
        searchQuery="concert"
      />,
    );
    expect(screen.queryByText("Studio version")).toBeNull();
    await userEvent.dblClick(screen.getByText("Live performance"));
    expect(props.handleFileSelect).toHaveBeenCalledWith(video, [video]);
  },
);
