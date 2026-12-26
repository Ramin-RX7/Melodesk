import { app, net } from "electron";
import type { LyricsCandidate, LyricsFailure } from "../../renderer/types";
import { parseLrc } from "../../utils/syncedLyrics";

type TrackSignature = { title: string; artist: string; album: string; duration?: number };
type Lookup =
  | { status: "match"; candidate: LyricsCandidate }
  | { status: "review"; candidates: LyricsCandidate[] }
  | LyricsFailure;

const origin = "https://lrclib.net";
const textLimit = 64 * 1024;
const requestTimeout = 8000;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let lastRequest = 0;
let cooldown: Extract<LyricsFailure, { status: "cooldown" }> | undefined;
let requests = Promise.resolve();

export const getLyricsCooldown = () =>
  cooldown && cooldown.retryAt > Date.now() ? cooldown : undefined;

export const normalizeLyricsText = (text: unknown): string | undefined => {
  if (typeof text !== "string" || text.length > textLimit || text.includes("\0")) return;
  const normalized = text.replace(/\r\n?/g, "\n");
  const bytes = Buffer.from(normalized, "utf8");
  if (normalized.trim() && bytes.length <= textLimit && bytes.toString("utf8") === normalized) {
    return normalized;
  }
};

const comparable = (value: string) =>
  value.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();
const equal = (a: string, b: string) => comparable(a) === comparable(b);

const candidateOf = (value: unknown): LyricsCandidate | undefined => {
  if (typeof value !== "object" || value === null) return;
  const {
    id,
    trackName,
    artistName,
    albumName,
    duration,
    instrumental,
    plainLyrics,
    syncedLyrics,
  } = value as Record<string, unknown>;
  const text = normalizeLyricsText(plainLyrics);
  const timed = parseLrc(syncedLyrics);
  if (
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    typeof trackName !== "string" ||
    !trackName.trim() ||
    typeof artistName !== "string" ||
    typeof albumName !== "string" ||
    typeof duration !== "number" ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    instrumental !== false ||
    (text === undefined && timed === undefined)
  )
    return;
  return {
    id,
    title: trackName,
    artist: artistName,
    album: albumName,
    duration,
    ...(text === undefined ? {} : { text }),
    ...(timed === undefined ? {} : { syncedLyrics: timed }),
  };
};

type ResponseResult = { status: "ok"; value: unknown } | LyricsFailure;

async function request(endpoint: "/api/get" | "/api/search", params: URLSearchParams) {
  const run = async (): Promise<ResponseResult> => {
    const activeCooldown = getLyricsCooldown();
    if (activeCooldown) return activeCooldown;
    const delay = lastRequest + 300 - Date.now();
    if (delay > 0) await pause(delay);
    const signal = AbortSignal.timeout(requestTimeout);
    const url = new URL(endpoint, origin);
    url.search = params.toString();
    try {
      const response = await net.fetch(url.href, {
        signal,
        redirect: "error",
        credentials: "omit",
        headers: {
          Accept: "application/json",
          "User-Agent": `MeloDesk/${app.getVersion()} (https://github.com/Ramin-RX7/Melodesk)`,
        },
      });
      if (response.status === 429 || response.status === 503) {
        const header = response.headers.get("Retry-After")?.trim() ?? "";
        const seconds = /^\d+$/.test(header) ? Number(header) : NaN;
        const date = Date.parse(header);
        const wait = Number.isFinite(seconds)
          ? seconds * 1000
          : Number.isFinite(date)
            ? Math.max(0, date - Date.now())
            : 30_000;
        cooldown = {
          status: "cooldown",
          reason: response.status === 429 ? "rate-limit" : "busy",
          retryAt: Date.now() + Math.ceil(Math.max(1000, wait) * (1 + Math.random() * 0.3)),
        };
        void response.body?.cancel().catch(() => undefined);
        return cooldown;
      }
      if (!response.ok || !response.headers.get("Content-Type")?.includes("application/json")) {
        void response.body?.cancel().catch(() => undefined);
        return { status: response.status === 404 ? "no-match" : "provider-error" };
      }
      return { status: "ok", value: await response.json() };
    } catch {
      return { status: signal.aborted ? "timeout" : "provider-error" };
    } finally {
      lastRequest = Date.now();
    }
  };
  const next = requests.then(run);
  requests = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export async function lookupLyrics(track: TrackSignature, filenameTitle: string): Promise<Lookup> {
  const duration = Math.round(track.duration ?? 0);
  const hasDuration = duration >= 1 && duration <= 3600;
  const trackName = track.title || filenameTitle;
  if (!trackName.trim()) return { status: "no-match" };
  const params = new URLSearchParams({ track_name: trackName });
  if (track.artist) params.set("artist_name", track.artist);

  let exact: LyricsCandidate | undefined;
  let plainFallback: LyricsCandidate | undefined;
  let foundRecord = false;
  if (track.title && track.artist && hasDuration) {
    const signature = new URLSearchParams(params);
    if (track.album) signature.set("album_name", track.album);
    signature.set("duration", String(duration));
    const result = await request("/api/get", signature);
    if (result.status === "ok") {
      if (
        typeof result.value !== "object" ||
        result.value === null ||
        Array.isArray(result.value)
      ) {
        return { status: "provider-error" };
      }
      foundRecord = true;
      exact = candidateOf(result.value);
      if (
        exact &&
        equal(track.title, exact.title) &&
        equal(track.artist, exact.artist) &&
        (!track.album || !exact.album || equal(track.album, exact.album)) &&
        Math.abs((track.duration ?? duration) - exact.duration) <= 2
      ) {
        if (exact.syncedLyrics) return { status: "match", candidate: exact };
        plainFallback = exact;
      }
    } else if (result.status !== "no-match") {
      return result;
    }
  }

  const result = await request("/api/search", params);
  if (plainFallback && (result.status !== "ok" || !Array.isArray(result.value)))
    return { status: "match", candidate: plainFallback };
  if (result.status !== "ok") {
    if (result.status === "no-match") {
      if (exact) return { status: "review", candidates: [exact] };
      if (foundRecord) return { status: "no-plain-lyrics" };
    }
    return result;
  }
  if (!Array.isArray(result.value)) return { status: "provider-error" };
  const candidates = new Map<number, LyricsCandidate>();
  if (exact) candidates.set(exact.id, exact);
  for (const record of result.value.slice(0, 20)) {
    const candidate = candidateOf(record);
    if (candidate && (!candidates.has(candidate.id) || candidate.syncedLyrics))
      candidates.set(candidate.id, candidate);
  }
  const agreement = (candidate: LyricsCandidate) =>
    Number(equal(trackName, candidate.title)) +
    Number(!!track.artist && equal(track.artist, candidate.artist)) +
    Number(!!track.album && equal(track.album, candidate.album));
  const difference = (candidate: LyricsCandidate) =>
    hasDuration ? Math.abs((track.duration ?? duration) - candidate.duration) : 0;
  if (plainFallback && ![...candidates.values()].some((c) => c.syncedLyrics))
    return { status: "match", candidate: plainFallback };
  if (candidates.size) {
    return {
      status: "review",
      candidates: [...candidates.values()].sort(
        (a, b) =>
          Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) ||
          agreement(b) - agreement(a) ||
          difference(a) - difference(b),
      ),
    };
  }
  return { status: foundRecord || result.value.length ? "no-plain-lyrics" : "no-match" };
}
