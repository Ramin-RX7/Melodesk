import { useCallback, useEffect, useRef, useState } from "react";
import type { FileItem } from "../renderer/types";
import { ANALYSIS_SAMPLE_RATE, type VolumeAnalysisResult } from "../types/volumeAnalysis";
import { analyzeVolume } from "../renderer/analyzeVolume";
import { replayGainFactor } from "../utils/replayGain";

type Attempt = { result: VolumeAnalysisResult | null; unavailable?: true };

export function useTrackVolumeAnalysis() {
  const measurements = useRef(new Map<string, VolumeAnalysisResult>());
  const lane = useRef<Promise<unknown>>(Promise.resolve());
  const speculative = useRef<AbortController | undefined>(undefined);
  const [, refresh] = useState(0);

  const cached = useCallback((track: FileItem) => {
    const result = measurements.current.get(track.path);
    if (
      result &&
      track.mtime !== undefined &&
      Math.abs(track.mtime - result.mtime) < 0.001 &&
      track.metadata?.fileSize === result.size
    ) {
      return result;
    }
  }, []);

  const factorFor = (track: FileItem) =>
    replayGainFactor(track.metadata?.replayGain ?? cached(track)?.gain);

  const measure = useCallback(
    (
      track: FileItem,
      signal: AbortSignal,
      canDecode?: (pcmSize: number) => boolean,
    ): Promise<Attempt> => {
      // Keep an aborted native decode in the lane until Chromium actually finishes it.
      const run = async (): Promise<Attempt> => {
        if (signal.aborted) return { result: null };
        try {
          const prepared = await window.api.prepareVolumeAnalysis(track.path);
          if (signal.aborted) return { result: null };
          if (prepared.status === "unavailable") return { result: null, unavailable: true };
          let result: VolumeAnalysisResult | null;
          if (prepared.status === "cached") {
            result = prepared.result;
          } else {
            const pcmSize =
              Math.ceil(prepared.duration * ANALYSIS_SAMPLE_RATE) *
              prepared.channels *
              Float32Array.BYTES_PER_ELEMENT;
            if (canDecode) {
              // Gapless is usually ready shortly after a new track begins.
              for (let attempt = 0; attempt < 16 && !canDecode(pcmSize); attempt++) {
                if (signal.aborted) return { result: null };
                await new Promise<void>((resolve) => setTimeout(resolve, 125));
              }
              if (signal.aborted || !canDecode(pcmSize)) return { result: null };
            }
            const gain = await analyzeVolume(track.path, prepared.size, signal);
            if (signal.aborted) return { result: null };
            result = await window.api.storeVolumeAnalysis(track.path, prepared.revision, gain);
          }
          if (signal.aborted) return { result: null };
          if (!result) return { result: null, unavailable: true };
          measurements.current.set(track.path, result);
          refresh((value) => value + 1);
          return { result };
        } catch {
          return signal.aborted ? { result: null } : { result: null, unavailable: true };
        }
      };
      const work = lane.current.then(run);
      lane.current = work;
      return work;
    },
    [],
  );

  const cancelBackground = useCallback(() => {
    speculative.current?.abort();
    speculative.current = undefined;
  }, []);

  const prepareBackground = useCallback(
    (current: FileItem, next: FileItem | undefined, canDecode: (pcmSize: number) => boolean) => {
      cancelBackground();
      const controller = new AbortController();
      speculative.current = controller;
      const run = async () => {
        for (const track of [current, next?.path !== current.path ? next : undefined]) {
          if (controller.signal.aborted) break;
          if (track && !track.metadata?.replayGain && !cached(track)) {
            await measure(track, controller.signal, canDecode);
          }
        }
      };
      void run();
      return cancelBackground;
    },
    [cached, cancelBackground, measure],
  );

  useEffect(() => cancelBackground, [cancelBackground]);
  return { cached, factorFor, measure, prepareBackground, cancelBackground };
}
