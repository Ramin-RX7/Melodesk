import type { SmartSource } from "../../utils/smartPlaylistRules";

type Change = SmartSource | "settings" | "all" | "time";
let listener: ((change: Change) => void) | undefined;
export const onSmartPlaylistChange = (callback: (change: Change) => void) => {
  listener = callback;
};
export const smartPlaylistChanged = (change: Change) => listener?.(change);
