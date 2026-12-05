import type { UserConfig } from "../renderer/types";

type TransitionSettings = Pick<UserConfig, "gaplessPlayback" | "crossfadeSeconds" | "pauseFadeMs">;

const duration = (value: number | undefined, max: number, step: number) =>
  typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(0, Math.round(value / step) * step))
    : 0;

export function normalizeTransitionSettings(
  settings: Partial<TransitionSettings>,
): TransitionSettings {
  const gaplessPlayback = settings.gaplessPlayback === true;
  return {
    gaplessPlayback,
    crossfadeSeconds: gaplessPlayback ? 0 : duration(settings.crossfadeSeconds, 12, 1),
    pauseFadeMs: duration(settings.pauseFadeMs, 1000, 50),
  };
}
