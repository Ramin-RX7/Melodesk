import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaybackTransport } from "../../../src/hooks/playbackTransport";
import { getPlaybackGraph } from "../../../src/hooks/useEqualizer";
import { FakeAudioContext, fire, setMedia } from "../../helpers/audio";
import { silentWav } from "../../fixtures/generate.mjs";

const first = "/music/first.wav";
const second = "/music/second.wav";

describe("playback transitions", () => {
  let audio: HTMLAudioElement;
  let transport: PlaybackTransport;
  let ref: { current: HTMLAudioElement | null };
  let ctx: FakeAudioContext;

  beforeEach(() => {
    vi.useFakeTimers();
    audio = document.createElement("audio");
    ref = { current: audio };
    transport = new PlaybackTransport(ref);
    transport.bind(audio);
    getPlaybackGraph(audio);
    ctx = FakeAudioContext.instances.at(-1)!;
    ctx.state = "running";
    transport.load(first);
  });

  afterEach(() => {
    transport.dispose();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("fades the combined output before a Space pause and can cancel the fade", async () => {
    setMedia(audio, { paused: false, duration: 10 });
    const finish = vi.fn(() => transport.pause());
    transport.pauseWithFade(250, finish);
    expect(ctx.gains[0].gain.linearRampToValueAtTime).toHaveBeenLastCalledWith(0, 0.25);
    expect(audio.paused).toBe(false);
    ctx.currentTime = 0.1;
    transport.pauseWithFade(250, finish);
    expect(ctx.gains[0].gain.cancelAndHoldAtTime).toHaveBeenCalledWith(0.1);
    await vi.advanceTimersByTimeAsync(250);
    expect(finish).not.toHaveBeenCalled();

    ctx.currentTime = 1;
    transport.pauseWithFade(250, finish);
    ctx.currentTime = 1.25;
    await vi.advanceTimersByTimeAsync(250);
    expect(finish).toHaveBeenCalledOnce();
    expect(audio.paused).toBe(true);
    expect(ctx.gains[0].gain.value).toBe(1);
  });

  it.each([1, 5, 12])(
    "crossfades for %i seconds and promotes the next element once",
    async (seconds) => {
      setMedia(audio, { paused: false, duration: 30, currentTime: 30 - seconds });
      const advance = vi.fn();
      transport.setNext({ path: second, key: "next", fadeSeconds: seconds, advance });
      const incoming = ctx.sources[1].element;
      Object.defineProperty(incoming, "readyState", { value: 4 });
      setMedia(incoming, { duration: 30 });
      await vi.advanceTimersByTimeAsync(80);
      expect(ref.current).toBe(incoming);
      expect(advance).toHaveBeenCalledOnce();
      expect(ctx.gains[1].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, seconds);
      expect(ctx.gains[3].gain.linearRampToValueAtTime).toHaveBeenCalledWith(1, seconds);
      expect(ctx.gains[1].connections).toEqual(ctx.gains[3].connections);
      const ended = vi.fn();
      transport.events.addEventListener("ended", ended);
      fire(audio, "ended");
      expect(ended).not.toHaveBeenCalled();
      transport.pause();
      expect(incoming.paused).toBe(true);
      expect(audio.paused).toBe(true);
    },
  );

  it("ramps track normalization independently of crossfade and master volume", async () => {
    transport.load(first, 0.5);
    setMedia(audio, { paused: false, duration: 30, currentTime: 25 });
    const advance = vi.fn();
    transport.setNext({ path: second, key: "next", fadeSeconds: 5, replayGain: 0.8, advance });
    const incoming = ctx.sources[1].element;
    Object.defineProperty(incoming, "readyState", { value: 4 });
    setMedia(incoming, { duration: 30 });
    transport.setVolume(0.35);
    expect(ctx.gains[2].gain.value).toBe(1);
    expect(ctx.gains[4].gain.value).toBe(1);
    ctx.currentTime = 0.1;
    transport.setNormalizeVolume(true);
    expect(ctx.gains[2].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.5, 0.1, 0.01);
    expect(ctx.gains[4].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.8, 0.1, 0.01);
    await vi.advanceTimersByTimeAsync(80);
    expect(ref.current).toBe(incoming);
    transport.updateTrackGain(second, 0.65);
    expect(ctx.gains[4].gain.value).toBe(0.65);
    expect(ctx.gains[2].gain.value).toBe(0.5);
    expect(audio.volume).toBe(0.35);
    expect(incoming.volume).toBe(0.35);
    transport.setNormalizeVolume(false);
    expect(ctx.gains[2].gain.value).toBe(1);
    expect(ctx.gains[4].gain.value).toBe(1);
    expect(ctx.gains[1].gain.linearRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(0, 5.1);
    expect(ctx.gains[3].gain.linearRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(1, 5.1);
    transport.load("/music/untagged.wav");
    transport.setNormalizeVolume(true);
    expect(ctx.gains[4].gain.value).toBe(1);
  });

  it("schedules verified decoded tracks on the same clock and cancels that boundary on seek", async () => {
    const file = Uint8Array.from(silentWav(2));
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(file, {
            headers: { "Content-Length": String(file.byteLength) },
          }),
      ),
    );
    const buffer = { duration: 2, length: 96000, numberOfChannels: 1 } as AudioBuffer;
    ctx.decodeAudioData.mockResolvedValue(buffer);
    transport.setNormalizeVolume(true);
    transport.load(first, 0.5);
    await transport.play(true);
    const advance = vi.fn();
    transport.setNext({ path: second, key: "next", fadeSeconds: 0, replayGain: 0.7, advance });
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.buffers[0].start).toHaveBeenCalledWith(0, 0);
    expect(ctx.buffers[1].start).toHaveBeenCalledWith(2, 0);
    expect(ctx.buffers[0].connections).toEqual([ctx.gains[4]]);
    expect(ctx.buffers[1].connections).toEqual([ctx.gains[5]]);
    expect(ctx.gains[4].gain.value).toBe(0.5);
    expect(ctx.gains[5].gain.value).toBe(0.7);
    transport.setNormalizeVolume(false);
    expect(ctx.gains[4].gain.value).toBe(1);
    expect(ctx.gains[5].gain.value).toBe(1);
    transport.setNormalizeVolume(true);

    ctx.currentTime = 0.5;
    transport.seek(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(ctx.buffers[1].stop).toHaveBeenCalledOnce();
    expect(ctx.buffers[2].start).toHaveBeenCalledWith(0.5, 1);
    expect(ctx.buffers[3].start).toHaveBeenCalledWith(1.5, 0);
    ctx.currentTime = 1.5;
    ctx.buffers[2].onended?.();
    expect(advance).toHaveBeenCalledOnce();
    expect(transport.path).toBe(second);
    expect(transport.time).toBe(0);
  });

  it("uses streaming playback when the decoder reports unverified samples", async () => {
    const file = Uint8Array.from(silentWav(2));
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(file, {
            headers: { "Content-Length": String(file.byteLength) },
          }),
      ),
    );
    ctx.decodeAudioData.mockResolvedValue({
      duration: 2.5,
      length: 120000,
      numberOfChannels: 1,
    } as AudioBuffer);
    await transport.play(true);
    expect(ctx.buffers).toHaveLength(0);
    expect(audio.paused).toBe(false);
  });
});
