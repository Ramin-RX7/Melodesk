import type { RefObject } from "react";
import { audioUrl, decodeGapless, MAX_PCM_BYTES } from "../utils/gaplessAudio";
import { connectPlaybackStream, getPlaybackGraph } from "./useEqualizer";

type NextTrack = {
  path: string;
  key: string;
  fadeSeconds: number;
  replayGain?: number;
  advance: () => void;
};
type BufferedTrack = {
  path: string;
  audio: AudioBuffer;
  offset: number;
  start: number;
  replayGain: number;
  normalization?: GainNode;
  node?: AudioBufferSourceNode;
};

const events = [
  "timeupdate",
  "seeked",
  "loadedmetadata",
  "loadeddata",
  "resize",
  "emptied",
  "loadstart",
  "play",
  "playing",
  "pause",
  "ended",
  "error",
] as const;
const pcmBytes = (audio: AudioBuffer) =>
  audio.length * audio.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;

const setGain = (param: AudioParam, value: number, now: number) => {
  param.cancelScheduledValues(now);
  param.setValueAtTime(value, now);
};

export class PlaybackTransport {
  readonly events = new EventTarget();
  private primary?: HTMLMediaElement;
  private secondary?: HTMLMediaElement;
  private observed = new Set<HTMLMediaElement>();
  private volume = 1;
  private normalizeVolume = false;
  private streamGains = new WeakMap<HTMLMediaElement, number>();
  private next?: NextTrack;
  private preload?: { element: HTMLMediaElement; starting: boolean };
  private retiring?: { element: HTMLMediaElement; timer: ReturnType<typeof setTimeout> };
  private buffered?: BufferedTrack;
  private scheduled?: BufferedTrack;
  private nextDecode?: AbortController;
  private decodingNext = false;
  private currentDecode?: AbortController;
  private triedBuffered = false;
  private monitor?: ReturnType<typeof setInterval>;
  private fadeTimer?: ReturnType<typeof setTimeout>;
  private deferredEnd = false;

  constructor(private audioRef: RefObject<HTMLMediaElement | null>) {}

  bind(element: HTMLMediaElement) {
    this.primary = element;
    this.audioRef.current = element;
    this.observe(element);
  }

  dispose() {
    this.clear();
    this.observed.forEach((element) =>
      events.forEach((event) => element.removeEventListener(event, this.forward)),
    );
    this.observed.clear();
    this.streamGains = new WeakMap();
    this.secondary = undefined;
    this.primary = undefined;
    this.bufferGain = undefined;
  }

  get time() {
    const track = this.buffered;
    if (!track) return this.audioRef.current?.currentTime || 0;
    const elapsed = track.node ? Math.max(0, this.graph!.ctx.currentTime - track.start) : 0;
    return Math.min(track.audio.duration, track.offset + elapsed);
  }

  get duration() {
    return this.buffered?.audio.duration ?? this.audioRef.current?.duration ?? 0;
  }

  get paused() {
    return this.buffered ? !this.buffered.node : (this.audioRef.current?.paused ?? true);
  }

  canAnalyzeVolume(pcmSize: number) {
    // Leave the playback decoder the slot while it is preparing a gapless boundary.
    return (
      !this.currentDecode &&
      !this.decodingNext &&
      pcmSize +
        (this.buffered ? pcmBytes(this.buffered.audio) : 0) +
        (this.scheduled ? pcmBytes(this.scheduled.audio) : 0) <=
        MAX_PCM_BYTES
    );
  }

  get path() {
    if (this.buffered) return this.buffered.path.replace(/\\/g, "/");
    const src = this.audioRef.current?.getAttribute("src");
    return src?.startsWith("media://") ? decodeURIComponent(src.slice("media://".length)) : null;
  }

  private get graph() {
    const element = this.primary ?? this.audioRef.current;
    return element ? getPlaybackGraph(element) : undefined;
  }

  private emit(type: string) {
    this.events.dispatchEvent(new Event(type));
  }

  private observe(element: HTMLMediaElement) {
    if (this.observed.has(element)) return;
    this.observed.add(element);
    events.forEach((event) => element.addEventListener(event, this.forward));
  }

  private forward = (event: Event) => {
    if (event.currentTarget !== this.audioRef.current || this.buffered) return;
    if (event.type === "ended") {
      if (this.finishNaturally()) this.emit("ended");
      return;
    }
    if (event.type === "error") this.cancelPauseFade();
    if (event.type === "play" || event.type === "pause") this.updateMonitor();
    this.emit(event.type);
  };

  load(path: string, replayGain = 1) {
    this.resetTransition();
    const audio = this.audioRef.current;
    if (audio) {
      this.setStreamGain(audio, replayGain);
      audio.src = audioUrl(path);
    }
  }

  relocateBuffer(path: string) {
    if (!this.buffered) return false;
    this.buffered.path = path;
    return true;
  }

  clear() {
    this.resetTransition();
    const audio = this.audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      this.setStreamGain(audio, 1);
    }
  }

  private resetTransition() {
    this.cancelPauseFade();
    this.currentDecode?.abort();
    this.currentDecode = undefined;
    this.next = undefined;
    this.cancelPreparation();
    this.finishTail();
    this.stop(this.buffered);
    this.buffered = undefined;
    this.triedBuffered = false;
    this.deferredEnd = false;
    this.updateMonitor();
  }

  async play(gapless: boolean) {
    if (this.currentDecode) return;
    if (this.deferredEnd) {
      this.deferredEnd = false;
      this.emit("ended");
      return;
    }
    const audio = this.audioRef.current;
    if (!audio) return;
    if (this.buffered) {
      if (!this.buffered.node) this.startBuffer(this.buffered);
      return;
    }
    if (!audio.paused && (gapless || this.next?.fadeSeconds)) return;
    const path = this.path;
    if (gapless && path && !this.triedBuffered && /\.(wav|flac|mp3)$/i.test(path)) {
      this.triedBuffered = true;
      const request = new AbortController();
      this.currentDecode = request;
      const graph = this.graph!;
      void graph.ctx.resume().catch(() => undefined);
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(1500)]);
      // decodeAudioData itself is not abortable. Fall back promptly if its deadline passes.
      const decoded = await Promise.race([
        decodeGapless(graph.ctx, path, MAX_PCM_BYTES, signal).catch(() => undefined),
        new Promise<undefined>((resolve) =>
          signal.addEventListener("abort", () => resolve(undefined), { once: true }),
        ),
      ]);
      if (this.currentDecode !== request || request.signal.aborted) return;
      this.currentDecode = undefined;
      if (decoded && graph.ctx.state === "running") {
        this.buffered = {
          path,
          audio: decoded,
          replayGain: this.streamGains.get(audio) ?? 1,
          offset: Math.min(audio.currentTime, decoded.duration),
          start: 0,
        };
        this.startBuffer(this.buffered);
        return;
      }
    }
    await audio.play();
  }

  pause() {
    this.currentDecode?.abort();
    this.currentDecode = undefined;
    this.cancelPreparation();
    this.finishTail();
    if (this.buffered) {
      this.buffered.offset = this.time;
      this.stop(this.buffered);
      this.emit("pause");
    } else {
      this.audioRef.current?.pause();
    }
    this.cancelPauseFade();
    this.updateMonitor();
  }

  pauseWithFade(ms: number, finish: () => void) {
    if (this.fadeTimer !== undefined) {
      this.cancelPauseFade(true);
      this.prepare();
      return;
    }
    const graph = this.graph;
    if (!ms || !graph || this.paused || graph.ctx.state !== "running") {
      finish();
      return;
    }
    this.cancelPreparation();
    const end = graph.ctx.currentTime + ms / 1000;
    setGain(graph.output.gain, 1, graph.ctx.currentTime);
    graph.output.gain.linearRampToValueAtTime(0, end);
    const check = () => {
      const remaining = end - graph.ctx.currentTime;
      if (remaining > 0.001 && graph.ctx.state === "running") {
        this.fadeTimer = setTimeout(check, Math.ceil(remaining * 1000));
      } else {
        finish();
      }
    };
    this.fadeTimer = setTimeout(check, ms);
  }

  private cancelPauseFade(smooth = false) {
    if (this.fadeTimer === undefined) return;
    clearTimeout(this.fadeTimer);
    this.fadeTimer = undefined;
    const graph = this.graph;
    if (!graph) return;
    const now = graph.ctx.currentTime;
    if (smooth) {
      graph.output.gain.cancelAndHoldAtTime(now);
      graph.output.gain.linearRampToValueAtTime(1, now + 0.02);
    } else setGain(graph.output.gain, 1, now);
  }

  seek(time: number) {
    this.deferredEnd = false;
    this.cancelPauseFade();
    this.cancelPreparation();
    this.finishTail();
    if (this.buffered) {
      const running = !!this.buffered.node;
      this.stop(this.buffered);
      this.buffered.offset = Math.max(0, Math.min(time, this.buffered.audio.duration));
      if (running) this.startBuffer(this.buffered, false);
      this.emit("timeupdate");
      this.emit("seeked");
    } else if (this.audioRef.current) {
      this.audioRef.current.currentTime = time;
      this.prepare();
    }
  }

  setVolume(volume: number) {
    this.volume = volume;
    if (this.audioRef.current) this.audioRef.current.volume = volume;
    if (this.primary) this.primary.volume = volume;
    if (this.secondary) this.secondary.volume = volume;
    if (this.bufferGain) this.bufferGain.gain.value = volume;
  }

  private applyNormalization(node: GainNode, replayGain: number, smooth: boolean) {
    const ctx = this.graph!.ctx;
    const now = ctx.currentTime;
    const gain = this.normalizeVolume ? replayGain : 1;
    if (smooth && ctx.state === "running") {
      node.gain.setTargetAtTime(gain, now, 0.01);
    } else {
      setGain(node.gain, gain, now);
    }
  }

  private setStreamGain(element: HTMLMediaElement, replayGain: number, smooth = false) {
    if ((this.streamGains.get(element) ?? 1) === replayGain) return;
    this.streamGains.set(element, replayGain);
    if (!this.normalizeVolume || !this.graph) return;
    const { normalization } = connectPlaybackStream(this.graph, element);
    this.applyNormalization(normalization, replayGain, smooth);
  }

  private setBufferGain(track: BufferedTrack, replayGain: number, smooth = true) {
    if (track.replayGain === replayGain) return;
    track.replayGain = replayGain;
    if (track.normalization) this.applyNormalization(track.normalization, replayGain, smooth);
  }

  setNormalizeVolume(enabled: boolean) {
    if (this.normalizeVolume === enabled) return;
    this.normalizeVolume = enabled;
    for (const element of this.observed) {
      const replayGain = this.streamGains.get(element);
      if (replayGain === undefined || replayGain === 1 || !this.graph) continue;
      const { normalization } = connectPlaybackStream(this.graph, element);
      this.applyNormalization(normalization, replayGain, true);
    }
    for (const track of [this.buffered, this.scheduled]) {
      if (track?.normalization)
        this.applyNormalization(track.normalization, track.replayGain, true);
    }
  }

  get trackGain() {
    const audio = this.audioRef.current;
    return this.buffered?.replayGain ?? (audio ? this.streamGains.get(audio) : undefined) ?? 1;
  }

  updateTrackGain(path: string, replayGain: number, smooth = true) {
    if (this.path !== path.replace(/\\/g, "/")) return;
    if (this.buffered) this.setBufferGain(this.buffered, replayGain, smooth);
    else if (this.audioRef.current) this.setStreamGain(this.audioRef.current, replayGain, smooth);
  }

  setNext(next?: NextTrack) {
    if (
      this.next?.key !== next?.key ||
      this.next?.fadeSeconds !== next?.fadeSeconds ||
      this.next?.path !== next?.path
    ) {
      this.cancelPreparation();
    }
    this.next = next;
    if (next && this.preload && !this.preload.starting) {
      this.setStreamGain(this.preload.element, next.replayGain ?? 1);
    }
    if (next && this.scheduled && this.scheduled.start > (this.graph?.ctx.currentTime ?? 0)) {
      this.setBufferGain(this.scheduled, next.replayGain ?? 1, false);
    }
    this.prepare();
    this.updateMonitor();
  }

  private prepare() {
    const next = this.next;
    if (!next || this.fadeTimer !== undefined) return;
    if (this.buffered) {
      if (!next.fadeSeconds && this.buffered.node && !this.scheduled && !this.nextDecode)
        this.prepareBuffer(next, this.buffered);
    } else if (next.fadeSeconds && !this.preload && !this.retiring && this.primary) {
      if (!this.secondary) {
        this.secondary = document.createElement("video");
        this.secondary.setAttribute("playsinline", "");
        this.secondary.crossOrigin = "anonymous";
        this.observe(this.secondary);
      }
      const element = this.audioRef.current === this.primary ? this.secondary : this.primary;
      element.preload = "auto";
      element.volume = this.volume;
      this.setStreamGain(element, next.replayGain ?? 1);
      element.src = audioUrl(next.path);
      setGain(
        connectPlaybackStream(this.graph!, element).fade.gain,
        0,
        this.graph!.ctx.currentTime,
      );
      this.preload = { element, starting: false };
    }
  }

  private cancelPreparation() {
    this.nextDecode?.abort();
    this.nextDecode = undefined;
    this.decodingNext = false;
    this.stop(this.scheduled);
    this.scheduled = undefined;
    if (this.preload) {
      this.releaseStream(this.preload.element);
      this.preload = undefined;
    }
  }

  private releaseStream(element: HTMLMediaElement) {
    element.pause();
    element.removeAttribute("src");
    element.load();
    this.setStreamGain(element, 1);
    if (this.graph)
      setGain(connectPlaybackStream(this.graph, element).fade.gain, 1, this.graph.ctx.currentTime);
  }

  private finishTail() {
    if (!this.retiring) return;
    clearTimeout(this.retiring.timer);
    this.releaseStream(this.retiring.element);
    this.retiring = undefined;
  }

  private updateMonitor() {
    if (!this.paused && (this.buffered || this.next?.fadeSeconds)) {
      this.monitor ??= setInterval(() => {
        if (this.buffered) this.emit("timeupdate");
        else void this.startCrossfade();
      }, 80);
    } else if (this.monitor !== undefined) {
      clearInterval(this.monitor);
      this.monitor = undefined;
    }
  }

  private async startCrossfade() {
    const preload = this.preload;
    const next = this.next;
    const outgoing = this.audioRef.current;
    if (
      !preload ||
      !next ||
      !outgoing ||
      outgoing.paused ||
      preload.starting ||
      this.fadeTimer !== undefined
    )
      return;
    const incoming = preload.element;
    const remaining = outgoing.duration - outgoing.currentTime;
    const length = Math.min(next.fadeSeconds, outgoing.duration / 2, incoming.duration / 2);
    if (!(remaining > 0 && remaining <= length) || incoming.readyState < 3) return;
    preload.starting = true;
    try {
      await incoming.play();
    } catch {
      if (this.preload === preload) this.cancelPreparation();
      return;
    }
    const preparedNext = this.next;
    if (
      !preparedNext ||
      this.preload !== preload ||
      this.audioRef.current !== outgoing ||
      outgoing.paused
    )
      return;
    const fade = Math.min(length, outgoing.duration - outgoing.currentTime);
    if (!(fade > 0)) {
      this.cancelPreparation();
      return;
    }
    const graph = this.graph!;
    const now = graph.ctx.currentTime;
    const from = connectPlaybackStream(graph, outgoing).fade.gain;
    const to = connectPlaybackStream(graph, incoming).fade.gain;
    setGain(from, 1, now);
    setGain(to, 0, now);
    from.linearRampToValueAtTime(0, now + fade);
    to.linearRampToValueAtTime(1, now + fade);
    this.preload = undefined;
    this.emit("timeupdate");
    this.audioRef.current = incoming;
    this.next = undefined;
    this.retiring = {
      element: outgoing,
      timer: setTimeout(
        () => {
          this.finishTail();
          this.prepare();
        },
        Math.ceil(fade * 1000),
      ),
    };
    this.advance(preparedNext);
  }

  private bufferGain?: GainNode;

  private makeNode(track: BufferedTrack, at: number) {
    const { ctx, input } = this.graph!;
    if (!this.bufferGain) {
      this.bufferGain = ctx.createGain();
      this.bufferGain.gain.value = this.volume;
      this.bufferGain.connect(input);
    }
    const node = ctx.createBufferSource();
    node.buffer = track.audio;
    const normalization = ctx.createGain();
    track.normalization = normalization;
    this.applyNormalization(normalization, track.replayGain, false);
    node.connect(normalization);
    normalization.connect(this.bufferGain);
    node.onended = () => {
      node.disconnect();
      normalization.disconnect();
      if (this.buffered !== track || track.node !== node) return;
      this.emit("timeupdate");
      track.node = undefined;
      track.normalization = undefined;
      track.offset = track.audio.duration;
      const scheduled = this.scheduled;
      const next = this.next;
      if (scheduled?.node && next) {
        this.scheduled = undefined;
        this.buffered = scheduled;
        this.next = undefined;
        this.advance(next);
      } else if (this.finishNaturally()) {
        this.emit("ended");
      }
      this.updateMonitor();
    };
    track.node = node;
    track.start = at;
    node.start(at, track.offset);
  }

  private startBuffer(track: BufferedTrack, notify = true) {
    const { ctx } = this.graph!;
    const at = Math.ceil(ctx.currentTime * ctx.sampleRate) / ctx.sampleRate;
    track.offset = Math.min(
      track.audio.duration,
      Math.round(track.offset * ctx.sampleRate) / ctx.sampleRate,
    );
    this.makeNode(track, at);
    if (notify) ["loadedmetadata", "play", "playing"].forEach((event) => this.emit(event));
    this.prepare();
    this.updateMonitor();
  }

  private prepareBuffer(next: NextTrack, current: BufferedTrack) {
    const request = new AbortController();
    this.nextDecode = request;
    this.decodingNext = true;
    const { ctx } = this.graph!;
    const end = current.start + current.audio.duration - current.offset;
    const decoded =
      next.path.replace(/\\/g, "/") === current.path.replace(/\\/g, "/")
        ? Promise.resolve(current.audio)
        : decodeGapless(
            ctx,
            next.path,
            MAX_PCM_BYTES - pcmBytes(current.audio),
            request.signal,
          ).catch(() => undefined);
    void decoded.then((buffer) => {
      if (this.nextDecode === request) this.decodingNext = false;
      if (
        request.signal.aborted ||
        this.buffered !== current ||
        !current.node ||
        !buffer ||
        ctx.currentTime + 0.02 >= end
      )
        return;
      this.scheduled = {
        path: next.path,
        audio: buffer,
        replayGain: this.next?.replayGain ?? 1,
        offset: 0,
        start: end,
      };
      this.makeNode(this.scheduled, end);
    });
  }

  private stop(track?: BufferedTrack) {
    const node = track?.node;
    if (!track || !node) return;
    track.node = undefined;
    node.onended = null;
    node.stop();
    node.disconnect();
    track.normalization?.disconnect();
    track.normalization = undefined;
  }

  private advance(next: NextTrack) {
    next.advance();
    ["loadstart", "loadedmetadata", "play", "playing"].forEach((event) => this.emit(event));
    this.updateMonitor();
  }

  private finishNaturally() {
    if (this.fadeTimer === undefined) return true;
    this.deferredEnd = true;
    this.pause();
    this.emit("pause");
    return false;
  }
}
