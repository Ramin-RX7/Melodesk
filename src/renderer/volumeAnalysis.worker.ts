import { TrackLoudness } from "../utils/trackLoudness";

let meter: TrackLoudness | undefined;
self.onmessage = ({ data }: MessageEvent<Float32Array[] | "finish">) => {
  if (data === "finish") {
    self.postMessage(meter?.result() ?? null);
    return;
  }
  meter ??= new TrackLoudness(data.length);
  meter.add(data);
  self.postMessage("ready");
};
