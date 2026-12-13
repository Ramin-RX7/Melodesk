import fs from "node:fs";
import path from "node:path";
import NodeID3 from "node-id3";
import { beforeEach, describe, expect, it } from "vitest";

import { CacheMap } from "../../../src/main/services/cacheService";
import { hashPath } from "../../../src/main/services/hashUtil";
import { ScanProgress } from "../../../src/main/services/library/libraryScanner";
import { freshMain, profilePath, seedUserData, TestLibrary, useLibrary } from "../../helpers/main";
import { silentMp3 } from "../../fixtures/generate.mjs";
import { readTrackReplayGain, replayGainFactor } from "../../../src/utils/replayGain";

let lib: TestLibrary;
let scanner: typeof import("../../../src/main/services/library/libraryScanner");

beforeEach(async () => {
  await freshMain();
  lib = await useLibrary();
  fs.mkdirSync(await profilePath("art_cache"), { recursive: true });
  scanner = await import("../../../src/main/services/library/libraryScanner");
});

const scan = (previous: CacheMap = {}, onProgress: (p: ScanProgress) => void = () => {}) =>
  scanner.scanLibrary([lib.a, lib.b], {
    signal: new AbortController().signal,
    previous,
    onProgress,
  });

function taggedFlac() {
  const streamInfo = Buffer.alloc(34);
  streamInfo.writeUInt16BE(192);
  streamInfo.writeUInt16BE(192, 2);
  streamInfo.writeBigUInt64BE((44100n << 44n) | (15n << 36n) | 192n, 10);
  const fields = ["REPLAYGAIN_TRACK_GAIN=+3.00 dB", "REPLAYGAIN_TRACK_PEAK=0.9"];
  const uint32 = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const comments = Buffer.concat([
    uint32(0),
    uint32(fields.length),
    ...fields.flatMap((field) => [uint32(Buffer.byteLength(field)), Buffer.from(field)]),
  ]);
  // A single 192-sample constant subframe, with the FLAC header and frame CRCs.
  const frame = Buffer.from("fff8190800ba00000030b2", "hex");
  return Buffer.concat([
    Buffer.from("fLaC"),
    Buffer.from([0, 0, 0, streamInfo.length]),
    streamInfo,
    Buffer.from([0x84, 0, 0, comments.length]),
    comments,
    frame,
  ]);
}

describe("scanLibrary", () => {
  it("reads track ReplayGain in ID3 and FLAC tags and refreshes older cached metadata once", async () => {
    const mp3 = lib.file("Library A/Tagged.mp3");
    const flac = lib.file("Library A/Tagged.flac");
    fs.writeFileSync(
      mp3,
      Buffer.concat([
        NodeID3.create({
          title: "Tagged",
          userDefinedText: [
            { description: "REPLAYGAIN_TRACK_GAIN", value: "-6.00 dB" },
            { description: "REPLAYGAIN_TRACK_PEAK", value: "0.91" },
            { description: "REPLAYGAIN_ALBUM_GAIN", value: "-15.00 dB" },
          ],
        }),
        silentMp3(1),
      ]),
    );
    fs.writeFileSync(flac, taggedFlac());

    const cache: CacheMap = {};
    await scan(cache);
    expect(cache[hashPath(mp3)].metadata?.replayGain).toEqual({ gainDb: -6, peak: 0.91 });
    expect(cache[hashPath(flac)].metadata?.replayGain).toEqual({ gainDb: 3, peak: 0.9 });
    for (const original of [mp3, flac]) {
      delete cache[hashPath(original)].metadata!.replayGain;
    }
    const refreshed = await scan(cache);
    expect(refreshed.find((item) => item.path === mp3)?.metadata?.replayGain).toEqual({
      gainDb: -6,
      peak: 0.91,
    });
    expect(refreshed.find((item) => item.path === flac)?.metadata?.replayGain).toEqual({
      gainDb: 3,
      peak: 0.9,
    });
    const again = await scan(cache);
    expect(again.find((item) => item.path === mp3)).toBe(
      refreshed.find((item) => item.path === mp3),
    );
    expect(
      again.find((item) => item.path.endsWith("field recording.wav"))?.metadata?.replayGain,
    ).toBeNull();
  });

  it("finds every audio file and nothing else", async () => {
    const files = await scan();
    expect(files.map((f) => f.name).sort()).toEqual(
      [
        "01 Duet.mp3",
        "01 First Light.mp3",
        "02 Guest Spot.mp3",
        "02 Second Wind.mp3",
        "03 Third Rail.mp3",
        "Lone Single.mp3",
        "Night Drive.mp3",
        "Same Title.mp3",
        "field recording.wav",
        "untagged track.mp3",
      ].sort(),
    );
    for (const f of files) {
      expect(f.isMedia).toBe(true);
      expect(f.mtime).toBeGreaterThan(0);
    }
    const first = files.find((f) => f.name === "01 First Light.mp3")!;
    expect(first.metadata).toMatchObject({ title: "First Light", album: "Album One" });
  });

  it("reuses unchanged files and re-reads changed ones", async () => {
    const previous: CacheMap = {};
    const firstRun = await scan(previous);
    expect(Object.keys(previous)).toHaveLength(firstRun.length); // parsed files are remembered

    const changed = lib.file("Library B/Night Drive.mp3");
    fs.appendFileSync(changed, Buffer.alloc(417)); // size and mtime change
    const secondRun = await scan(previous);

    for (const item of secondRun) {
      const before = firstRun.find((f) => f.path === item.path)!;
      if (item.path === changed) expect(item).not.toBe(before);
      else expect(item).toBe(before); // the very same object: not parsed again
    }
  });

  it("reports progress: discovering, then reading every file", async () => {
    const events: ScanProgress[] = [];
    const files = await scan({}, (p) => events.push(p));
    expect(events[0].phase).toBe("discovering");
    const last = events.at(-1)!;
    expect(last).toMatchObject({ phase: "reading", processed: files.length, total: files.length });
  });

  it("stops with an AbortError when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      scanner.scanLibrary([lib.a], {
        signal: controller.signal,
        previous: {},
        onProgress: () => {},
      }),
    ).rejects.toThrow(/abort/i);
  });

  it("skips folders it can't read", async () => {
    const files = await scanner.scanLibrary([lib.a, path.join(lib.root, "missing")], {
      signal: new AbortController().signal,
      previous: {},
      onProgress: () => {},
    });
    expect(files.length).toBe(8);
  });
});

it("uses amplitude scaling and per-track clipping protection, ignoring malformed and album-only tags", () => {
  expect(replayGainFactor({ gainDb: -6 })).toBeCloseTo(0.501187);
  expect(replayGainFactor({ gainDb: 6, peak: 0.8 })).toBe(1.25);
  expect(replayGainFactor({ gainDb: 6 })).toBe(1);
  expect(replayGainFactor({ gainDb: 6, peak: -1 })).toBe(1);
  expect(replayGainFactor({ gainDb: 0, peak: 1.25 })).toBe(0.8);
  const parsed = readTrackReplayGain({
    vorbis: [
      { id: "REPLAYGAIN_TRACK_GAIN", value: "+12 dB garbage" },
      { id: "REPLAYGAIN_ALBUM_GAIN", value: "-6 dB" },
    ],
  });
  expect(parsed).toBeNull();
  expect(replayGainFactor(parsed)).toBe(1);
});

describe("getDirectoryTree", () => {
  it("lists folders first, then files by name, with song details from the cache", async () => {
    const single = lib.file("Library A/Singles/Lone Single.mp3");
    await seedUserData({
      "library_cache.json": {
        [hashPath(single)]: {
          name: "Lone Single.mp3",
          path: single,
          isDirectory: false,
          isMedia: true,
          hash: "id-1",
          metadata: { title: "From the cache" },
        },
      },
    });
    const tree = await scanner.getDirectoryTree(lib.a);
    expect(tree.map((i) => i.name)).toEqual(["Album One", "Album Two", "Singles"]);
    expect(tree.every((i) => i.isDirectory)).toBe(true);

    const singles = tree.find((i) => i.name === "Singles")!.children!;
    expect(singles.map((i) => i.name)).toEqual([
      "field recording.wav",
      "Lone Single.mp3",
      "notes.txt",
      "untagged track.mp3",
    ]);
    expect(singles.find((i) => i.name === "Lone Single.mp3")).toMatchObject({
      hash: "id-1",
      metadata: { title: "From the cache" },
    });
    // Not in the cache yet: shown by file name, with its location-based id.
    const untagged = singles.find((i) => i.name === "untagged track.mp3")!;
    expect(untagged.metadata).toBeUndefined();
    expect(untagged.hash).toBe(hashPath(untagged.path));
    expect(singles.find((i) => i.name === "notes.txt")!.isMedia).toBe(false);
  });

  it("returns an empty list for a folder that doesn't exist", async () => {
    expect(await scanner.getDirectoryTree(path.join(lib.root, "nope"))).toEqual([]);
  });
});
