type SampleInfo = { frames: number; rate: number; channels: number };

const MAX_FILE_BYTES = 64 * 1024 * 1024;
export const MAX_PCM_BYTES = 256 * 1024 * 1024;

const fourCC = (view: DataView, offset: number, tag: string) =>
  offset >= 0 &&
  offset + tag.length <= view.byteLength &&
  [...tag].every((letter, i) => view.getUint8(offset + i) === letter.charCodeAt(0));

function pcmWave(view: DataView): SampleInfo | undefined {
  if (!fourCC(view, 8, "WAVE")) return;
  const end = view.getUint32(4, true) + 8;
  if (end > view.byteLength) return;
  let format: { rate: number; channels: number; alignment: number } | undefined;
  let bytes: number | undefined;
  for (let cursor = 12; cursor + 8 <= end;) {
    const size = view.getUint32(cursor + 4, true);
    const start = cursor + 8;
    if (start + size > end) return;
    if (fourCC(view, cursor, "fmt ") && size >= 16) {
      if (view.getUint16(start, true) !== 1) return; // PCM
      format = {
        rate: view.getUint32(start + 4, true),
        channels: view.getUint16(start + 2, true),
        alignment: view.getUint16(start + 12, true),
      };
    } else if (fourCC(view, cursor, "data")) {
      if (bytes !== undefined) return;
      bytes = size;
    }
    cursor = start + size + (size % 2);
  }
  if (format && bytes && format.alignment && bytes % format.alignment === 0) {
    return { rate: format.rate, channels: format.channels, frames: bytes / format.alignment };
  }
}

function flac(view: DataView): SampleInfo | undefined {
  // STREAMINFO is the first FLAC metadata block. Its packed fields include the total sample count.
  if (view.byteLength < 42 || (view.getUint32(4) & 0x7fffffff) !== 34) return;
  const hi = view.getUint32(18);
  return {
    rate: hi >>> 12,
    channels: ((hi >>> 9) & 7) + 1,
    frames: (hi & 15) * 2 ** 32 + view.getUint32(22),
  };
}

function taggedMp3(view: DataView): SampleInfo | undefined {
  let start = 0;
  if (fourCC(view, 0, "ID3")) {
    if (view.byteLength < 10) return;
    for (let i = 6; i < 10; i++) {
      const byte = view.getUint8(i);
      if (byte > 127) return;
      start = (start << 7) | byte;
    }
    start += 10 + (view.getUint8(3) === 4 && view.getUint8(5) & 0x10 ? 10 : 0);
  }
  if (start + 4 > view.byteLength) return;
  const header = view.getUint32(start);
  if (header >>> 21 !== 0x7ff || ((header >>> 17) & 3) !== 1) return; // MPEG Layer III
  const version = (header >>> 19) & 3;
  const sampleIndex = (header >>> 10) & 3;
  if (version === 1 || sampleIndex === 3) return;
  const rate = [44100, 48000, 32000][sampleIndex] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const channels = ((header >>> 6) & 3) === 3 ? 1 : 2;
  const info = start + 4 + (version === 3 ? (channels === 1 ? 17 : 32) : channels === 1 ? 9 : 17);
  if (!fourCC(view, info, "Xing") && !fourCC(view, info, "Info")) return;
  if (info + 12 > view.byteLength) return;
  const flags = view.getUint32(info + 4);
  if (!(flags & 1) || flags > 15) return;
  const frameCount = view.getUint32(info + 8);
  const encoder = info + 12 + (flags & 2 ? 4 : 0) + (flags & 4 ? 100 : 0) + (flags & 8 ? 4 : 0);
  if (
    encoder + 24 > view.byteLength ||
    !["LAME", "Lavc", "Lavf"].some((tag) => fourCC(view, encoder, tag))
  )
    return;
  const delay = view.getUint16(encoder + 21) >>> 4;
  const padding = view.getUint16(encoder + 22) & 0xfff;
  if (!delay || !padding) return;
  return { rate, channels, frames: frameCount * (version === 3 ? 1152 : 576) - delay - padding };
}

export function gaplessSampleInfo(data: ArrayBuffer): SampleInfo | undefined {
  const view = new DataView(data);
  if (fourCC(view, 0, "RIFF")) return pcmWave(view);
  if (fourCC(view, 0, "fLaC")) return flac(view);
  return taggedMp3(view);
}

export const audioUrl = (filePath: string) =>
  `media://${encodeURIComponent(filePath.replace(/\\/g, "/"))}`;

export async function decodeGapless(
  context: AudioContext,
  path: string,
  remainingBytes: number,
  signal: AbortSignal,
) {
  if (!/\.(flac|wav|mp3)$/i.test(path)) return;
  const response = await fetch(audioUrl(path), { signal });
  const size = Number(response.headers.get("Content-Length"));
  if (!response.ok || !Number.isSafeInteger(size) || size <= 0 || size > MAX_FILE_BYTES) {
    await response.body?.cancel();
    return;
  }
  const reader = response.body?.getReader();
  if (!reader) return;
  const data = new ArrayBuffer(size);
  const buffer = new Uint8Array(data);
  let received = 0;
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      if (received + chunk.value.byteLength > size) return;
      buffer.set(chunk.value, received);
      received += chunk.value.byteLength;
    }
  } finally {
    if (received !== size) await reader.cancel().catch(() => undefined);
  }
  if (signal.aborted || received !== size) return;
  const info = gaplessSampleInfo(data);
  if (!info || info.frames <= 0 || info.rate <= 0 || info.channels <= 0) return;
  const frames = Math.round((info.frames / info.rate) * context.sampleRate);
  if ((frames + 1) * info.channels * Float32Array.BYTES_PER_ELEMENT > remainingBytes) return;
  const decoded = await context.decodeAudioData(data);
  // Chromium applies the MP3 trim itself. Reject material discrepancies instead of
  // trimming again. Sample-rate conversion can round the duration by one output frame.
  const tolerance = context.sampleRate === info.rate ? 0 : 1;
  if (
    !signal.aborted &&
    decoded.numberOfChannels === info.channels &&
    Math.abs(decoded.length - frames) <= tolerance
  ) {
    return decoded;
  }
}
