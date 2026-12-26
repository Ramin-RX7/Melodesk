import { renderApp } from "../../helpers/app";
import { song } from "../../helpers/songs";
import { fire } from "../../helpers/audio";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { VideoArtwork, VideoContext } from "../../../src/renderer/components/VideoArtwork";
import { PlaybackTransport } from "../../../src/hooks/playbackTransport";

it("shows only the active video, follows transport slot switches and keeps audio-only artwork", () => {
  const drawImage = vi.fn();
  const mock = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
  const video = () => {
    const el = document.createElement("video");
    Object.defineProperties(el, {
      videoWidth: { value: 160 },
      videoHeight: { value: 90 },
      readyState: { value: 3 },
    });
    el.requestVideoFrameCallback = vi.fn(() => 12);
    el.cancelVideoFrameCallback = vi.fn();
    return el;
  };
  const first = video();
  const element = { current: first };
  const transport = new PlaybackTransport(element);
  const expand = vi.fn();
  const view = render(
    <VideoContext.Provider value={{ element, transport, path: "active.mp4", expand }}>
      <VideoArtwork path="active.mp4" />
      <VideoArtwork path="other.mp4" />
    </VideoContext.Provider>,
  );
  try {
    expect(drawImage).toHaveBeenCalledWith(first, 0, 0, 2, 1);
    fireEvent.click(screen.getByRole("button", { name: "Fullscreen video" }));
    expect(expand).toHaveBeenCalledOnce();
    const second = video();
    element.current = second;
    act(() => {
      transport.events.dispatchEvent(new Event("playing"));
    });
    expect(first.cancelVideoFrameCallback).toHaveBeenCalledWith(12);
    expect(drawImage).toHaveBeenLastCalledWith(second, 0, 0, 2, 1);
    Object.defineProperty(element, "current", { value: document.createElement("audio") });
    act(() => {
      transport.events.dispatchEvent(new Event("loadeddata"));
    });
    expect(screen.queryByRole("button", { name: "Fullscreen video" })).toBeNull();
  } finally {
    view.unmount();
    mock.mockRestore();
  }
});

it("keeps the normal playback bar mounted when video enters and leaves fullscreen", async () => {
  const track = song({ path: "C:/Music/clip.mp4", title: "Video" });
  track.metadata = { ...track.metadata, hasVideo: true };
  const mock = vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D);
  const { audio } = await renderApp({
    library: [track],
    session: { currentTrackPath: track.path, queue: [track.path], currentIndex: 0 },
  });
  const original = screen.getByTitle("Next");
  const originalFullscreen = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
  const enter = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "requestFullscreen");
  const exit = Object.getOwnPropertyDescriptor(document, "exitFullscreen");
  let full: HTMLElement | null = null;
  const change = (node: HTMLElement | null) => {
    full = node;
    document.dispatchEvent(new Event("fullscreenchange"));
  };
  Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => full });
  Object.defineProperty(HTMLElement.prototype, "requestFullscreen", {
    configurable: true,
    value: async function (this: HTMLElement) {
      change(this);
    },
  });
  Object.defineProperty(document, "exitFullscreen", {
    configurable: true,
    value: async () => change(null),
  });
  try {
    Object.defineProperties(audio, {
      videoWidth: { value: 160 },
      videoHeight: { value: 90 },
      readyState: { value: 3 },
    });
    audio.requestVideoFrameCallback = vi.fn(() => 4);
    audio.cancelVideoFrameCallback = vi.fn();
    act(() => fire(audio, "loadeddata"));
    const expandButton = await screen.findByTitle("Fullscreen video");
    const preview = expandButton.parentElement!.querySelector("canvas")!;
    fireEvent.doubleClick(preview);
    expect(document.fullscreenElement).not.toBeNull();
    fireEvent.doubleClick(document.fullscreenElement!.querySelector("canvas")!);
    expect(document.fullscreenElement).toBeNull();
    fireEvent.keyDown(document.body, { code: "KeyF" });
    expect(document.fullscreenElement).not.toBeNull();
    fireEvent.keyDown(document.body, { code: "KeyF", repeat: true });
    expect(document.fullscreenElement).not.toBeNull();
    fireEvent.keyDown(document.body, { code: "KeyF" });
    expect(document.fullscreenElement).toBeNull();
    fireEvent.click(expandButton);
    const container = document.fullscreenElement!;
    expect(container).toContainElement(original);
    expect(container.querySelector("canvas")?.parentElement).toHaveStyle({ inset: "0" });
    const bar = original.closest('[style*="position: fixed"]')!;
    const thumbnail = bar.querySelector("canvas");
    expect(thumbnail?.parentElement).toHaveStyle({ gridRow: "1 / 3", height: "100%" });
    expect(original).not.toBeVisible();
    vi.useFakeTimers();
    const bottom = () => fireEvent.mouseMove(container, { clientY: window.innerHeight - 1 });
    const away = () => fireEvent.mouseMove(container, { clientY: 5 });
    bottom();
    expect(original).toBeVisible();
    away();
    act(() => vi.advanceTimersByTime(1500));
    expect(original).toBeVisible();
    bottom();
    act(() => vi.advanceTimersByTime(500));
    expect(original).toBeVisible();
    away();
    act(() => vi.advanceTimersByTime(2000));
    expect(original).not.toBeVisible();
    expect(bar).toHaveStyle({
      opacity: "0",
      transition: "opacity 150ms ease-out, visibility 0s linear 150ms",
    });
    bottom();
    expect(container.querySelectorAll('input[type="range"]')).toHaveLength(2);
    for (const title of ["Previous", "Queue", "Lyrics"])
      expect(container).toContainElement(screen.getByTitle(title));
    fireEvent.click(screen.getByTitle("Exit fullscreen"));
    expect(document.fullscreenElement).toBeNull();
    expect(screen.getByTitle("Next")).toBe(original);
  } finally {
    vi.useRealTimers();
    mock.mockRestore();
    for (const [obj, key, descriptor] of [
      [document, "fullscreenElement", originalFullscreen],
      [HTMLElement.prototype, "requestFullscreen", enter],
      [document, "exitFullscreen", exit],
    ] as const) {
      if (descriptor) Object.defineProperty(obj, key, descriptor);
      else Reflect.deleteProperty(obj, key);
    }
  }
});
