import { useEffect, useRef, useState } from "react";
import type { DuplicateProgress, DuplicateScanResult } from "../types/libraryHealth";

export function useDuplicateScan() {
  const [progress, setProgress] = useState<DuplicateProgress>();
  const [result, setResult] = useState<DuplicateScanResult>();
  const running = useRef(false);
  useEffect(
    () =>
      window.api.onDuplicateScanProgress((next) => {
        if (running.current) setProgress(next);
      }),
    [],
  );

  const start = async () => {
    if (running.current) return;
    running.current = true;
    setProgress({ phase: "checking", processed: 0, total: 0 });
    setResult(undefined);
    try {
      setResult(await window.api.scanDuplicateFiles());
    } catch (error) {
      console.error("Couldn’t check for identical files:", error);
      setResult({ status: "failed" });
    } finally {
      running.current = false;
      setProgress(undefined);
    }
  };
  const cancel = async () => {
    try {
      await window.api.cancelDuplicateScan();
    } catch (error) {
      console.error("Couldn’t cancel the duplicate check:", error);
    }
  };
  return { progress, result, start, cancel };
}
