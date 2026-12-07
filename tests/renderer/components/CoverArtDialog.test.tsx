import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { ArtistPictureDialog } from "../../../src/renderer/components/ArtistPictureDialog";
import { CoverArtDialog } from "../../../src/renderer/components/CoverArtDialog";
import { installApi } from "../../helpers/api";
import { song } from "../../helpers/songs";

const first = song({ title: "First song", artist: "Alpha" });
const second = song({ title: "Second song", artist: "Beta" });
const tracks = [
  { track: first, revision: "a" },
  { track: second, revision: "b" },
];
const image = { token: "chosen", preview: "data:image/png;base64,abc" };
const options = () => within(screen.getByRole("dialog"));

it("selects just the current song, and applies an optional sibling selection", async () => {
  const updated = { ...first, metadata: { ...first.metadata, picture: "/covers/new.png" } };
  const api = installApi({
    getCoverArtTargets: async () => ({ mixedArtists: true, tracks }),
    pickCoverArtImage: async () => image,
    saveCoverArt: async () => ({
      results: [
        { path: first.path, status: "saved", track: updated },
        { path: second.path, status: "write-failed" },
      ],
    }),
  });
  const user = userEvent.setup();
  const onSaved = vi.fn();
  const scope = { type: "song", path: first.path } as const;
  render(<CoverArtDialog scope={scope} onClose={vi.fn()} onSaved={onSaved} />);
  expect(await options().findByRole("checkbox", { name: /First song/ })).toBeChecked();
  const sibling = options().getByRole("checkbox", { name: /Second song/ });
  expect(sibling).not.toBeChecked();
  await user.click(sibling);
  await user.click(options().getByRole("button", { name: "Choose JPEG or PNG" }));
  await user.click(options().getByRole("button", { name: "Save cover (2)" }));
  expect(api.saveCoverArt).toHaveBeenLastCalledWith(scope, image.token, [
    { path: first.path, revision: "a" },
    { path: second.path, revision: "b" },
  ]);
  expect(onSaved).toHaveBeenCalledWith([updated]);
  expect(await options().findByText(/Check whether it’s read-only/)).toBeInTheDocument();
  await user.click(options().getByRole("button", { name: "Save cover (1)" }));
  expect(api.saveCoverArt).toHaveBeenLastCalledWith(scope, image.token, [
    { path: second.path, revision: "b" },
  ]);
});

it.each([false, true])("loads album choices with mixed artists %s", async (mixedArtists) => {
  installApi({
    getCoverArtTargets: async () => ({ mixedArtists, tracks }),
  });
  render(
    <CoverArtDialog
      scope={{ type: "album", name: "Album One" }}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />,
  );
  const choices = await options().findAllByRole("checkbox");
  expect(choices.map((choice) => (choice as HTMLInputElement).checked)).toEqual([
    !mixedArtists,
    !mixedArtists,
  ]);
});

it("previews an artist photo without saving it until confirmed", async () => {
  const file = "/art_cache/artist_abc.png";
  const api = installApi({ selectArtistImage: async () => file });
  const user = userEvent.setup();
  const onSaved = vi.fn();
  render(
    <ArtistPictureDialog
      artist={{ name: "Alpha", bio: "Bio" }}
      onSaved={onSaved}
      onClose={vi.fn()}
    />,
  );
  await user.click(options().getByRole("button", { name: "Choose photo" }));
  const preview = await options().findByRole("img", { name: "New artist picture preview" });
  fireEvent.load(preview);
  expect(api.setArtistPicture).not.toHaveBeenCalled();
  await user.click(options().getByRole("button", { name: "Save photo" }));
  expect(api.setArtistPicture).toHaveBeenCalledWith("Alpha", file);
  expect(onSaved).toHaveBeenCalled();
});
