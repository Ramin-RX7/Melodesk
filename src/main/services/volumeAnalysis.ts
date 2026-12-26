import { app } from "electron";
import fs from "fs/promises";
import path from "path";
import { getCache } from "./cacheService";
import { hashPath } from "./hashUtil";
import { readJson, writeJson } from "./jsonStore";
import { isMediaFile } from "./library/mediaUtils";
import { canServe } from "./mediaAccess";
import { readAudioAnalysisInfo } from "./metadataService";
import { fileRevision } from "./tagWrites";

import type { TrackReplayGain } from "../../utils/replayGain";
import {
  ANALYSIS_SAMPLE_RATE,
  MAX_ANALYSIS_FILE_BYTES,
  MAX_ANALYSIS_PCM_BYTES,
  type VolumeAnalysisRequest,
  type VolumeAnalysisResult,
} from "../../types/volumeAnalysis";

const cachePath = path.join(app.getPath("userData"), "volume_analysis.json");
const version = 1;
type Entry = VolumeAnalysisResult & { revision: string };
let cache: Record<string, Entry> | undefined;

function getMeasurements() {
  if (!cache) {
    const stored = readJson<{ version: number; entries: Record<string, Entry> } | null>(
      cachePath,
      null,
      { label: "volume analysis", notifyUser: false },
    );
    cache = stored?.version === version && stored.entries ? stored.entries : {};
  }
  return cache;
}

function safeGain(input: unknown): input is TrackReplayGain {
  if (!input || typeof input !== "object") return false;
  const { gainDb, peak } = input as Partial<TrackReplayGain>;
  return (
    typeof gainDb === "number" &&
    Number.isFinite(gainDb) &&
    typeof peak === "number" &&
    Number.isFinite(peak) &&
    peak > 0
  );
}

async function inspect(input: unknown) {
  if (
    typeof input !== "string" ||
    !path.isAbsolute(input) ||
    input.includes("\0") ||
    !isMediaFile(input) ||
    !canServe(input)
  )
    return;
  const file = path.resolve(input);
  const stats = await fs.lstat(file, { bigint: true });
  if (!stats.isFile() || stats.size <= 0n || stats.size > BigInt(MAX_ANALYSIS_FILE_BYTES)) return;
  return { file, stats, key: hashPath(file), revision: fileRevision(stats) };
}

export async function prepareVolumeAnalysis(input: unknown): Promise<VolumeAnalysisRequest> {
  try {
    const target = await inspect(input);
    if (!target) return { status: "unavailable" };
    const { file, key, revision, stats } = target;
    const cached = getMeasurements()[key];
    if (cached?.revision === revision && (cached.gain === null || safeGain(cached.gain))) {
      return {
        status: "cached",
        result: { mtime: cached.mtime, size: cached.size, gain: cached.gain },
      };
    }

    const track = getCache()[key];
    const mtime = Number(stats.mtimeNs) / 1e6;
    const size = Number(stats.size);
    const currentTags =
      track?.mtime === mtime && track.metadata?.fileSize === size ? track.metadata : undefined;
    // The parser supplies duration and channels for a memory estimate before Chromium decodes.
    const info = currentTags?.channels ? currentTags : await readAudioAnalysisInfo(file);
    const { duration, channels } = info;
    if (
      !duration ||
      !Number.isFinite(duration) ||
      duration < 0.4 ||
      (channels !== 1 && channels !== 2) ||
      Math.ceil(duration * ANALYSIS_SAMPLE_RATE) * channels * Float32Array.BYTES_PER_ELEMENT >
        MAX_ANALYSIS_PCM_BYTES
    ) {
      return { status: "unavailable" };
    }
    return { status: "ready", revision, size, duration, channels };
  } catch {
    return { status: "unavailable" };
  }
}

export async function storeVolumeAnalysis(
  input: unknown,
  revision: unknown,
  gain: unknown,
): Promise<VolumeAnalysisResult | null> {
  if (gain !== null && !safeGain(gain)) return null;
  try {
    const target = await inspect(input);
    if (!target || target.revision !== revision) return null;
    const result = {
      mtime: Number(target.stats.mtimeNs) / 1e6,
      size: Number(target.stats.size),
      gain,
    };
    const entries = getMeasurements();
    entries[target.key] = { revision: target.revision, ...result };
    writeJson(cachePath, { version, entries }, { backup: false });
    return result;
  } catch {
    return null;
  }
}
