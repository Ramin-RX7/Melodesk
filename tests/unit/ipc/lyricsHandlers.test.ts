import fs from "node:fs/promises";
import path from "node:path";
import NodeID3 from "node-id3";
import { beforeEach, expect, it, vi } from "vitest";
import { hashPath } from "../../../src/main/services/hashUtil";
import type { LyricsFetchResult, LyricsSaveResult, LyricsState } from "../../../src/renderer/types";
import { silentMp3, solidPng } from "../../fixtures/generate.mjs";
import { freshMain, profilePath, seedUserData, useLibrary } from "../../helpers/main";

let electron: Awaited<ReturnType<typeof freshMain>>;
let file: string;
let wav: string;
const audio = silentMp3(10);
const lyrics = "Verse one\n\nمتن فارسی 🎵\n第二節";
const tags = {
  title: "Test Track",
  artist: "Test Artist",
  album: "Test Album",
  image: {
    mime: "image/png",
    type: { id: 3 },
    description: "Cover",
    imageBuffer: solidPng([9, 8, 7]),
  },
};

const record = {
  id: 10,
  trackName: tags.title,
  artistName: tags.artist,
  albumName: tags.album,
  duration: 10,
  plainLyrics: lyrics,
  instrumental: false,
};

beforeEach(async () => {
  electron = await freshMain();
  const lib = await useLibrary();
  file = lib.file("Library A/Singles/Lone Single.mp3");
  wav = lib.file("Library A/Singles/field recording.wav");
  await fs.writeFile(file, Buffer.concat([NodeID3.create(tags), audio]));
  await fs.mkdir(await profilePath("art_cache"), { recursive: true });
  await seedUserData({
    "library_cache.json": Object.fromEntries(
      [file, wav].map((target) => [
        hashPath(target),
        {
          path: target,
          name: path.basename(target),
          isMedia: true,
          isDirectory: false,
          hash: "kept-id",
        },
      ]),
    ),
  });
  (await import("../../../src/main/ipc/lyricsHandlers")).registerLyricsHandlers();
});

async function state() {
  const value = await electron.invoke<LyricsState>("get-lyrics-state", file);
  if (value.status !== "ready") throw new Error(value.status);
  return value;
}

const fetchLyrics = async () =>
  electron.invoke<LyricsFetchResult>("fetch-lyrics", file, (await state()).revision);
const saveLyrics = async (text: string) =>
  electron.invoke<LyricsSaveResult>("save-lyrics", file, (await state()).revision, text);

it("saves a strong match, reads it back and offers review for an existing tag", async () => {
  const original = await fs.readFile(file);
  electron.net.fetch.mockImplementation(async () => Response.json(record));
  expect(await fetchLyrics()).toMatchObject({
    status: "saved",
    track: { hash: "kept-id", metadata: { lyrics } },
  });
  const updated = await fs.readFile(file);
  expect(updated.subarray(-audio.length)).toEqual(audio);
  expect(NodeID3.read(updated)).toMatchObject({
    ...NodeID3.read(original),
    unsynchronisedLyrics: { language: "und", text: lyrics },
  });
  expect((await state()).lyrics).toBe(lyrics);
  const [url, options] = electron.net.fetch.mock.calls[0];
  const request = new URL(String(url));
  expect(request.origin + request.pathname).toBe("https://lrclib.net/api/get");
  expect(Object.fromEntries(request.searchParams)).toEqual({
    track_name: tags.title,
    artist_name: tags.artist,
    album_name: tags.album,
    duration: "10",
  });
  expect(options).toMatchObject({
    headers: { "User-Agent": expect.stringContaining("MeloDesk/") },
  });

  expect(await fetchLyrics()).toMatchObject({ status: "review", candidates: [{ text: lyrics }] });
  expect(await fs.readFile(file)).toEqual(updated);
  expect(await saveLyrics("My lyrics\r\n" + lyrics)).toMatchObject({ status: "saved" });
  expect((await state()).lyrics).toBe("My lyrics\n" + lyrics);
});

it("returns review for a different version and leaves instrumentals untouched", async () => {
  const original = await fs.readFile(file);
  const live = { ...record, trackName: "Test Track (Live)" };
  electron.net.fetch
    .mockResolvedValueOnce(Response.json(live))
    .mockResolvedValueOnce(Response.json([live, { ...record, id: 11 }]))
    .mockResolvedValueOnce(Response.json({ ...record, instrumental: true, plainLyrics: null }))
    .mockResolvedValueOnce(Response.json([{ ...record, instrumental: true, plainLyrics: null }]));
  expect(await fetchLyrics()).toMatchObject({
    status: "review",
    candidates: [{ id: 11 }, { id: 10 }],
  });
  expect(await fetchLyrics()).toEqual({ status: "no-plain-lyrics" });
  expect(await fs.readFile(file)).toEqual(original);
});

it("honors Retry-After across lookups while local editing stays available", async () => {
  const original = await fs.readFile(file);
  const start = Date.now();
  electron.net.fetch.mockResolvedValueOnce(
    new Response("rate limit", { status: 429, headers: { "Retry-After": "30" } }),
  );
  const limited = await fetchLyrics();
  expect(limited).toMatchObject({ status: "cooldown", reason: "rate-limit" });
  if (limited.status !== "cooldown") throw new Error(limited.status);
  expect(limited.retryAt).toBeGreaterThanOrEqual(start + 30_000);
  expect((await state()).cooldown).toEqual(limited);
  expect(await fetchLyrics()).toEqual(limited);
  expect(electron.net.fetch).toHaveBeenCalledTimes(1);
  expect(await fs.readFile(file)).toEqual(original);
  expect(await saveLyrics(lyrics)).toMatchObject({ status: "saved" });

  const now = vi.spyOn(Date, "now").mockReturnValue(limited.retryAt + 1);
  try {
    electron.net.fetch.mockResolvedValueOnce(new Response("busy", { status: 503 }));
    expect(await fetchLyrics()).toMatchObject({ status: "cooldown", reason: "busy" });
    expect(electron.net.fetch).toHaveBeenCalledTimes(2);
  } finally {
    now.mockRestore();
  }
});

it("refuses stale writes, files outside the cached library and non-MP3s", async () => {
  const { revision } = await state();
  await fs.writeFile(file, Buffer.concat([NodeID3.create({ title: "Changed" }), audio]));
  const changed = await fs.readFile(file);
  expect(await electron.invoke("save-lyrics", file, revision, lyrics)).toEqual({
    status: "changed",
  });
  const traversal =
    path.join(path.dirname(file), "nowhere") + path.sep + ".." + path.sep + path.basename(file);
  for (const target of [wav, traversal, path.join(path.dirname(file), "uncached.mp3")]) {
    expect(await electron.invoke("save-lyrics", target, revision, lyrics)).toEqual({
      status: "unsupported",
    });
    expect(await electron.invoke("fetch-lyrics", target, revision)).toEqual({
      status: "unsupported",
    });
  }
  expect(await fs.readFile(file)).toEqual(changed);
  expect(electron.net.fetch).not.toHaveBeenCalled();
});

it("looks up an untagged MP3 by filename for review and leaves it untouched", async () => {
  await fs.writeFile(file, audio);
  electron.net.fetch.mockResolvedValueOnce(Response.json([]));
  expect(await fetchLyrics()).toEqual({ status: "no-match" });
  const url = new URL(String(electron.net.fetch.mock.calls[0][0]));
  expect(url.pathname).toBe("/api/search");
  expect(Object.fromEntries(url.searchParams)).toEqual({ track_name: "Lone Single" });
  expect(await fs.readFile(file)).toEqual(audio);
});

it("allows only one write for the same file revision", async () => {
  const { revision } = await state();
  const writes = await Promise.all(
    ["First lyrics", "Second lyrics"].map((text) =>
      electron.invoke<LyricsSaveResult>("save-lyrics", file, revision, text),
    ),
  );
  expect(writes.map(({ status }) => status).sort()).toEqual(["changed", "saved"]);
});

it.each([2, 3, 4])("preserves ID3v2.%i frames outside the edited lyrics", async (version) => {
  const frame = Buffer.concat([
    Buffer.from(version === 2 ? "TT2" : "TIT2"),
    Buffer.alloc(version === 2 ? 3 : 6),
    Buffer.from("\0Title"),
  ]);
  frame[version === 2 ? 5 : 7] = 6;
  const header = Buffer.from([73, 68, 51, version, 0, 0, 0, 0, 0, frame.length]);
  await fs.writeFile(file, Buffer.concat([header, frame, audio]));
  expect(await saveLyrics(lyrics)).toMatchObject({ status: "saved" });
  expect(await saveLyrics("Replacement\n" + lyrics)).toMatchObject({ status: "saved" });
  const updated = await fs.readFile(file);
  expect(updated[3]).toBe(version);
  expect(updated.subarray(10, 10 + frame.length)).toEqual(frame);
  expect(updated.subarray(-audio.length)).toEqual(audio);
  expect((await state()).lyrics).toBe("Replacement\n" + lyrics);
});

it("adds lyrics to an untagged MP3 and refuses a tag with an unsupported layout", async () => {
  await fs.writeFile(file, audio);
  expect(await saveLyrics(lyrics)).toMatchObject({ status: "saved" });
  const tagged = await fs.readFile(file);
  tagged[5] = 0x80;
  await fs.writeFile(file, tagged);
  expect(await saveLyrics("Replacement")).toMatchObject({ status: "unsupported-tag" });
  expect(await fs.readFile(file)).toEqual(tagged);
});
