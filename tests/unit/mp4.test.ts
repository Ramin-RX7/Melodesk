import fs from "node:fs/promises";

import { expect, it } from "vitest";
import { freshMain, useLibrary, profilePath } from "../helpers/main";
import { solidPng } from "../fixtures/generate.mjs";

it("round trips MP4 video metadata, covers and both lyrics fields", async () => {
  await freshMain();
  const lib = await useLibrary();
  await fs.mkdir(await profilePath("art_cache"), { recursive: true });
  const file = lib.file("Library A/Singles/clip.MP4");
  const { atom } = await import("../../src/main/services/mp4Boxes");
  const track = (handler: string, codec: string) => {
    const description = Buffer.alloc(28);
    description.writeUInt16BE(2, 16);
    description.writeUInt16BE(16, 18);
    description.writeUInt16BE(44100, 24);
    const mdhd = Buffer.alloc(24);
    mdhd.writeUInt32BE(44100, 12);
    mdhd.writeUInt32BE(44100, 16);
    const tkhd = Buffer.alloc(84);
    tkhd.writeUInt32BE(handler === "vide" ? 1 : 2, 12);
    return atom(
      "trak",
      atom("tkhd", tkhd),
      atom(
        "mdia",
        atom("mdhd", mdhd),
        atom("hdlr", Buffer.alloc(8), Buffer.from(handler), Buffer.alloc(13)),
        atom(
          "minf",
          atom(
            "stbl",
            atom("stsz", Buffer.alloc(12)),
            atom("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), atom(codec, description)),
          ),
        ),
      ),
    );
  };
  const payload = atom("mdat", Buffer.from("untouched media"));
  const header = atom("ftyp", Buffer.from("isom"), Buffer.alloc(4), Buffer.from("isom"));
  const movie = atom("moov", track("vide", "avc1"), track("soun", "mp4a"));
  await fs.writeFile(file, Buffer.concat([header, movie, payload]));
  const { readLyricsMetadata, readSongMetadata } =
    await import("../../src/main/services/metadataService");
  const { replaceMp4Tags } = await import("../../src/main/services/mp4Tags");
  const { fileRevision } = await import("../../src/main/services/tagWrites");
  const revision = async () => fileRevision(await fs.lstat(file, { bigint: true }));
  const original = await revision();
  expect(await readSongMetadata(file)).toMatchObject({ hasVideo: true });
  const lines = [
    { atMs: 1234, text: "First" },
    { atMs: 65432, text: "Second" },
  ];
  const result = await replaceMp4Tags(file, original, {
    title: "New title",
    artist: "Artist",
    albumArtist: "Album Artist",
    album: "Record",
    year: "2020",
    genre: "Pop",
    lyrics: "Plain",
    lines,
    cover: { mime: "image/png", bytes: solidPng([6, 7, 8]) },
  });
  expect(result).toMatchObject({
    status: "saved",
    metadata: {
      title: "New title",
      artist: "Artist",
      albumArtist: "Album Artist",
      year: 2020,
      hasVideo: true,
      hasSyncedLyrics: true,
      picture: expect.any(String),
    },
  });
  expect(await readLyricsMetadata(file)).toMatchObject({ syncedLyrics: lines, lyrics: "Plain" });
  expect(await replaceMp4Tags(file, original, { title: "Oops" })).toEqual({ status: "changed" });
  expect(await replaceMp4Tags(file, await revision(), { album: "New album" })).toMatchObject({
    status: "saved",
    metadata: { title: "New title", album: "New album" },
  });
  expect(await readLyricsMetadata(file)).toMatchObject({ syncedLyrics: lines, lyrics: "Plain" });
  const resultBytes = await fs.readFile(file);
  expect(
    resultBytes.subarray(
      header.length + movie.length,
      header.length + movie.length + payload.length,
    ),
  ).toEqual(payload);
  const audioOnly = Buffer.concat([header, payload, atom("moov", track("soun", "mp4a"))]);
  await fs.writeFile(file, audioOnly);
  expect(await readSongMetadata(file)).toMatchObject({ hasVideo: false });
  const fragmented = Buffer.concat([audioOnly, atom("moof")]);
  await fs.writeFile(file, fragmented);
  expect(await replaceMp4Tags(file, await revision(), { title: "Refused" })).toEqual({
    status: "unsupported-tag",
  });
  expect(await fs.readFile(file)).toEqual(fragmented);
  await fs.writeFile(file, Buffer.concat([header, atom("moov", track("vide", "avc1")), payload]));
  await expect(readSongMetadata(file)).rejects.toThrow();
});
