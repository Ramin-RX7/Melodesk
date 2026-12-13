import { ANALYSIS_SAMPLE_RATE } from "../types/volumeAnalysis";
import type { TrackReplayGain } from "./replayGain";

const blockStep = ANALYSIS_SAMPLE_RATE / 10;
const absoluteGate = 10 ** ((-70 + 0.691) / 10);
const target = -18;

// BS.1770 K-weighting coefficients for the 48 kHz analysis context.
function biquad(b0: number, b1: number, b2: number, a1: number, a2: number) {
  let z1 = 0;
  let z2 = 0;
  return (input: number) => {
    const output = b0 * input + z1;
    z1 = b1 * input - a1 * output + z2;
    z2 = b2 * input - a2 * output;
    return output;
  };
}

export class TrackLoudness {
  private readonly filters: ((sample: number) => number)[];
  private readonly steps: number[] = [];
  private stepEnergy = 0;
  private frames = 0;
  private peak = 0;

  constructor(channels: number) {
    this.filters = Array.from({ length: channels }, () => {
      const shelf = biquad(
        1.53512485958697,
        -2.69169618940638,
        1.19839281085285,
        -1.69065929318241,
        0.73248077421585,
      );
      const highPass = biquad(1, -2, 1, -1.99004745483398, 0.99007225036621);
      return (sample: number) => highPass(shelf(sample));
    });
  }

  add(channels: Float32Array[]) {
    for (let frame = 0; frame < channels[0].length; frame++) {
      for (let channel = 0; channel < channels.length; channel++) {
        const sample = channels[channel][frame];
        this.peak = Math.max(this.peak, Math.abs(sample));
        const weighted = this.filters[channel](sample);
        this.stepEnergy += weighted * weighted;
      }
      if (++this.frames === blockStep) {
        this.steps.push(this.stepEnergy / blockStep);
        this.frames = 0;
        this.stepEnergy = 0;
      }
    }
  }

  result(): TrackReplayGain | null {
    const blocks: number[] = [];
    for (let i = 3; i < this.steps.length; i++) {
      const energy =
        (this.steps[i] + this.steps[i - 1] + this.steps[i - 2] + this.steps[i - 3]) / 4;
      if (energy > absoluteGate) blocks.push(energy);
    }
    if (!blocks.length || !Number.isFinite(this.peak) || this.peak <= 0) return null;
    const mean = (values: number[]) =>
      values.reduce((sum, value) => sum + value, 0) / values.length;
    const relativeGate = mean(blocks) / 10;
    const integrated =
      -0.691 + 10 * Math.log10(mean(blocks.filter((energy) => energy > relativeGate)));
    return Number.isFinite(integrated) ? { gainDb: target - integrated, peak: this.peak } : null;
  }
}
