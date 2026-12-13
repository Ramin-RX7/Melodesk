import VolumeWorker from "./volumeAnalysis.worker?worker";
import { audioUrl } from "../utils/gaplessAudio";
import type { TrackReplayGain } from "../utils/replayGain";
import { ANALYSIS_SAMPLE_RATE, MAX_ANALYSIS_PCM_BYTES } from "../types/volumeAnalysis";

async function loadAudio(path: string, size: number, signal: AbortSignal) {
  const response = await fetch(audioUrl(path), { signal });
  const reader = response.body?.getReader();
  if (!reader) throw new Error("Audio data is unavailable");
  let received = 0;
  try {
    if (!response.ok || Number(response.headers.get("Content-Length")) !== size) {
      throw new Error("Audio file changed");
    }
    const bytes = new Uint8Array(size);
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      if (received + chunk.value.length > size) throw new Error("Audio file changed");
      bytes.set(chunk.value, received);
      received += chunk.value.length;
    }
    if (received !== size) throw new Error("Audio file changed");
    return bytes.buffer;
  } finally {
    if (received !== size) await reader.cancel().catch(() => undefined);
  }
}

function measure(buffer: AudioBuffer, signal: AbortSignal): Promise<TrackReplayGain | null> {
  const worker = new VolumeWorker();
  return new Promise((resolve, reject) => {
    let offset = 0;
    const finish = () => {
      worker.terminate();
      signal.removeEventListener("abort", abort);
    };
    const abort = () => {
      finish();
      reject(signal.reason);
    };
    const send = () => {
      if (offset >= buffer.length) {
        worker.postMessage("finish");
        return;
      }
      const end = Math.min(offset + ANALYSIS_SAMPLE_RATE, buffer.length);
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) =>
        buffer.getChannelData(i).slice(offset, end),
      );
      offset = end;
      worker.postMessage(
        channels,
        channels.map((channel) => channel.buffer),
      );
    };
    worker.onmessage = ({ data }) => {
      if (data === "ready") send();
      else {
        finish();
        resolve(data);
      }
    };
    worker.onerror = (error) => {
      finish();
      reject(error);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else send();
  });
}

export async function analyzeVolume(
  path: string,
  size: number,
  signal: AbortSignal,
): Promise<TrackReplayGain | null> {
  const bytes = await loadAudio(path, size, signal);
  signal.throwIfAborted();
  const context = new OfflineAudioContext(1, 1, ANALYSIS_SAMPLE_RATE);
  const audio = await context.decodeAudioData(bytes);
  signal.throwIfAborted();
  if (
    (audio.numberOfChannels !== 1 && audio.numberOfChannels !== 2) ||
    audio.length * audio.numberOfChannels * Float32Array.BYTES_PER_ELEMENT > MAX_ANALYSIS_PCM_BYTES
  )
    return null;
  return measure(audio, signal);
}
