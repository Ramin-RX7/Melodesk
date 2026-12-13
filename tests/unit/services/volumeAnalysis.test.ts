import fs from "node:fs/promises";
import { expect, it, vi } from "vitest";
import { TrackLoudness } from "../../../src/utils/trackLoudness";
import { freshMain, useLibrary } from "../../helpers/main";

it("measures a reference tone, distinguishes mono from stereo, and skips silence", () => {
  const tone = Float32Array.from({ length: 48_000 }, (_, i) =>
    Math.sin((i * 2 * Math.PI * 997) / 48_000),
  );
  const mono = new TrackLoudness(1);
  mono.add([tone.subarray(0, 13_555)]);
  mono.add([tone.subarray(13_555)]);
  expect(mono.result()?.gainDb).toBeCloseTo(-18 + 3.01, 2);
  expect(mono.result()?.peak).toBeCloseTo(1);
  const stereo = new TrackLoudness(2);
  stereo.add([tone, tone]);
  expect(stereo.result()?.gainDb).toBeCloseTo(-18, 2);
  const silence = new TrackLoudness(1);
  silence.add([new Float32Array(48_000)]);
  expect(silence.result()).toBeNull();
});

it("persists local measurements, rejects stale writes, and ignores edited audio", async () => {
  const electron = await freshMain();
  const library = await useLibrary();
  const track = library.file("Library A/Album One/01 First Light.mp3");
  const gain = { gainDb: -6, peak: 0.9 };
  let service = await import("../../../src/main/services/volumeAnalysis");
  const first = await service.prepareVolumeAnalysis(track);
  if (first.status !== "ready") throw new Error("Expected an analyzable track");
  expect(first).toMatchObject({ duration: expect.any(Number), channels: expect.any(Number) });
  expect(await service.storeVolumeAnalysis(track, "outdated", gain)).toBeNull();
  expect(
    await service.storeVolumeAnalysis(track, first.revision, { gainDb: Infinity, peak: 1 }),
  ).toBeNull();
  expect(await service.storeVolumeAnalysis(track, first.revision, gain)).toMatchObject({ gain });

  electron.ipcMain.removeHandler("take-pending-notifications");
  vi.resetModules();
  service = await import("../../../src/main/services/volumeAnalysis");
  expect(await service.prepareVolumeAnalysis(track)).toMatchObject({
    status: "cached",
    result: { gain },
  });
  const removedFolder = library.file("outside.mp3");
  await fs.copyFile(track, removedFolder);
  expect(await service.prepareVolumeAnalysis(removedFolder)).toEqual({ status: "unavailable" });
  await fs.appendFile(track, Buffer.alloc(20));
  expect(await service.prepareVolumeAnalysis(track)).toMatchObject({ status: "ready" });
  expect(await service.storeVolumeAnalysis(track, first.revision, gain)).toBeNull();
});
