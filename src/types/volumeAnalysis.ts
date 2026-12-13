import type { TrackReplayGain } from "../utils/replayGain";

export const MAX_ANALYSIS_FILE_BYTES = 96 * 1024 * 1024;
export const MAX_ANALYSIS_PCM_BYTES = 192 * 1024 * 1024;
export const ANALYSIS_SAMPLE_RATE = 48_000;

export type VolumeAnalysisResult = {
  mtime: number;
  size: number;
  gain: TrackReplayGain | null;
};

export type VolumeAnalysisRequest =
  | { status: "unavailable" }
  | { status: "cached"; result: VolumeAnalysisResult }
  | {
      status: "ready";
      revision: string;
      size: number;
      duration: number;
      channels: number;
    };
