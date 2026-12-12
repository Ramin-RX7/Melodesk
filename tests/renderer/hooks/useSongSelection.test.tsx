import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { songRows, useSongSelection, type SongMenu } from "../../../src/hooks/useSongSelection";
import { songs } from "../../helpers/songs";
import type { FileItem } from "../../../src/renderer/types";

function List({ tracks, menu, play }: { tracks: FileItem[]; menu: SongMenu; play: () => void }) {
  const bind = useSongSelection({ list: songRows(tracks) }, menu);
  return (
    <>
      <div {...bind("list", 0)} onClick={play}>
        First rendered row
      </div>
      <div {...bind("list", tracks.length - 1)} onClick={play}>
        Last rendered row
      </div>
    </>
  );
}

it("selects offscreen rows and invalidates a menu snapshot if the list changes", () => {
  const tracks = songs(2000);
  const menu = vi.fn<SongMenu>();
  const play = vi.fn();
  const { rerender } = render(<List tracks={tracks} menu={menu} play={play} />);
  fireEvent.click(screen.getByText("First rendered row"), { ctrlKey: true });
  fireEvent.click(screen.getByText("Last rendered row"), { shiftKey: true });
  fireEvent.contextMenu(screen.getByText("Last rendered row"));
  expect(play).not.toHaveBeenCalled();
  const selection = menu.mock.calls[0][2]!;
  expect(selection.rows.map(({ track }) => track)).toEqual(tracks);
  rerender(<List tracks={tracks.slice(0, 20)} menu={menu} play={play} />);
  expect(selection.isCurrent()).toBe(false);
  expect(document.querySelectorAll("[data-song-selected]")).toHaveLength(0);
  fireEvent.click(screen.getByText("First rendered row"));
  expect(play).toHaveBeenCalledOnce();
});
