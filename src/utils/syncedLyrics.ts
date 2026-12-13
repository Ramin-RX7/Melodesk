export type TimedLyric = { atMs: number; text: string };

export const MAX_LRC_BYTES = 64 * 1024;
const MAX_TIMESTAMPS = 3000;
const MAX_TIMESTAMP = 0xffffffff;

export function normalizeTimedLyrics(input: unknown): TimedLyric[] | undefined {
  if (!Array.isArray(input) || !input.length || input.length > MAX_TIMESTAMPS) return;
  const lines: TimedLyric[] = [];
  let bytes = 0;
  for (const line of input) {
    if (!line || typeof line !== "object") return;
    const { atMs, text } = line as Partial<TimedLyric>;
    if (
      typeof atMs !== "number" ||
      !Number.isInteger(atMs) ||
      atMs < 0 ||
      atMs > MAX_TIMESTAMP ||
      typeof text !== "string" ||
      text.includes("\0") ||
      text.length > MAX_LRC_BYTES
    )
      return;
    const encoded = new TextEncoder().encode(text);
    if (new TextDecoder("utf-8", { ignoreBOM: true }).decode(encoded) !== text) return;
    bytes += encoded.length;
    if (bytes > MAX_LRC_BYTES) return;
    lines.push({ atMs, text: text.trim() });
  }
  if (lines.some(({ text }) => text)) return lines.sort((a, b) => a.atMs - b.atMs);
}

export function parseLrc(input: unknown): TimedLyric[] | undefined {
  if (
    typeof input !== "string" ||
    input.length > MAX_LRC_BYTES ||
    new TextEncoder().encode(input).length > MAX_LRC_BYTES ||
    input.includes("\0")
  )
    return;
  const lines: TimedLyric[] = [];
  let offset = 0;
  for (const raw of input.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/)) {
    let remaining = raw.trim();
    if (!remaining) continue;
    const metadata = /^\[([a-z][\w-]*):([^\]]*)\]$/i.exec(remaining);
    if (metadata) {
      if (metadata[1].toLowerCase() === "offset") {
        const value = metadata[2].trim();
        if (!/^[+-]?\d+$/.test(value) || Math.abs(Number(value)) > MAX_TIMESTAMP) return;
        offset = Number(value);
      }
      continue;
    }

    const times: number[] = [];
    for (let match; (match = /^\[(\d+):([0-5]\d)(?:\.(\d{1,3}))?\]/.exec(remaining));) {
      const [, minutes, seconds, fraction = ""] = match;
      const atMs =
        Number(minutes) * 60_000 + Number(seconds) * 1000 + Number(fraction.padEnd(3, "0"));
      if (atMs > MAX_TIMESTAMP || lines.length + times.length >= MAX_TIMESTAMPS) return;
      times.push(atMs);
      remaining = remaining.slice(match[0].length).trimStart();
    }
    if (!times.length || /^\[\d+:/.test(remaining)) return;
    const text = remaining.replace(/<\d+:[0-5]\d(?:\.\d{1,3})?>/g, "");
    for (const atMs of times) lines.push({ atMs, text });
  }
  return normalizeTimedLyrics(
    lines.map(({ atMs, text }) => ({ atMs: Math.max(0, atMs - offset), text })),
  );
}

export function activeLyricTime(lines: TimedLyric[], timeMs: number): number | undefined {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lines[middle].atMs <= timeMs) low = middle + 1;
    else high = middle;
  }
  return lines[low - 1]?.atMs;
}
