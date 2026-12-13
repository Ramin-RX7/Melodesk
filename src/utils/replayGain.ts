export type TrackReplayGain = { gainDb: number; peak?: number };

const decimal = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?";
const gainNumber = new RegExp(`^(${decimal})(?:\\s*dB)?$`, "i");
const peakNumber = new RegExp(`^(${decimal})$`, "i");

export function readTrackReplayGain(
  native?: Record<string, { id: string; value?: unknown }[]>,
): TrackReplayGain | null {
  let gainDb: number | undefined;
  let peak: number | undefined;
  for (const tags of Object.values(native ?? {})) {
    for (const { id, value } of tags) {
      const field = /^(?:TXXX:|----:com\.apple\.iTunes:)?REPLAYGAIN_TRACK_(GAIN|PEAK)$/i
        .exec(id)?.[1]
        .toUpperCase();
      if (!field || (typeof value !== "string" && typeof value !== "number")) continue;
      const match = (field === "GAIN" ? gainNumber : peakNumber).exec(String(value).trim());
      const parsed = Number(match?.[1]);
      if (!Number.isFinite(parsed)) continue;
      if (field === "GAIN") gainDb ??= parsed;
      else if (parsed > 0) peak ??= parsed;
    }
  }
  return gainDb === undefined ? null : { gainDb, ...(peak === undefined ? {} : { peak }) };
}

export function replayGainFactor(track?: TrackReplayGain | null) {
  if (!track || !Number.isFinite(track.gainDb)) return 1;
  const gain = 10 ** (track.gainDb / 20);
  if (!Number.isFinite(gain) || gain <= 0) return 1;
  const peak = track.peak && Number.isFinite(track.peak) && track.peak > 0 ? track.peak : 1;
  const factor = Math.min(gain, 1 / peak);
  const amplitude = Math.fround(factor);
  return amplitude > 0 && Number.isFinite(amplitude) ? factor : 1;
}
