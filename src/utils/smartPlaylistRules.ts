export const smartFields = {
  title: ["Title", "text", "library"],
  artist: ["Artist", "pick", "library"],
  albumArtist: ["Album Artist", "pick", "library"],
  album: ["Album", "pick", "library"],
  genre: ["Genre", "pick", "library"],
  year: ["Year", "number", "library"],
  trackNumber: ["Track Number", "number", "library"],
  bpm: ["BPM", "number", "library"],
  artwork: ["Embedded artwork", "boolean", "library"],
  lyrics: ["Lyrics", "boolean", "library"],
  filename: ["Filename", "text", "library"],
  folder: ["Library folder", "choice", "library"],
  format: ["File format", "choice", "library"],
  duration: ["Duration (seconds)", "number", "library"],
  bitrate: ["Bitrate (kbps)", "number", "library"],
  fileSize: ["File size (MiB)", "number", "library"],
  favorite: ["Favorite", "boolean", "favorites"],
  playlist: ["Regular playlist", "choice", "playlists"],
  playCount: ["Lifetime plays", "number", "history"],
  playsWithin: ["Plays in the past", "window", "history"],
  firstPlayed: ["First played", "date", "history"],
  lastPlayed: ["Last played", "date", "history"],
  added: ["Date added", "date", "library"],
} as const;

export type SmartField = keyof typeof smartFields;
const legacyFields = new Set<SmartField>([
  "artwork",
  "lyrics",
  "format",
  "bitrate",
  "bpm",
  "fileSize",
  "trackNumber",
]);
export const smartFieldOptions = (current: SmartField) =>
  (Object.keys(smartFields) as SmartField[]).filter(
    (field) => field === current || !legacyFields.has(field),
  );
export type SmartSource = (typeof smartFields)[SmartField][2];
export const smartOperators = {
  is: "Is",
  isNot: "Is not",
  oneOf: "Is any of",
  noneOf: "Is none of",
  contains: "Contains",
  excludes: "Does not contain",
  starts: "Starts with",
  notStarts: "Does not start with",
  less: "Is less than",
  more: "Is greater than",
  atLeast: "Is at least",
  between: "Is between",
  missing: "Is missing",
  yes: "Is yes",
  no: "Is no",
  within: "Is within the past",
  before: "Is before",
  after: "Is after",
  on: "Is on",
} as const;
export type SmartOperator = keyof typeof smartOperators;
const textOperators = [
  "is",
  "isNot",
  "contains",
  "excludes",
  "starts",
  "notStarts",
  "missing",
] as const;
const numberOperators = ["is", "isNot", "less", "more", "atLeast", "between", "missing"] as const;
export function operatorsFor(field: SmartField): readonly SmartOperator[] {
  if (field === "playlist") return ["is", "isNot"];
  const kind = smartFields[field][1];
  if (kind === "pick") return ["oneOf", "noneOf", ...textOperators];
  if (field === "format" || field === "folder")
    return ["is", "isNot", "oneOf", "noneOf", "missing"];
  if (kind === "boolean") return ["yes", "no"];
  if (kind === "choice") return ["is", "isNot", "missing"];
  if (kind === "date") return ["within", "on", "before", "after", "missing"];
  if (kind === "window") return ["is", "isNot", "less", "more", "atLeast", "between"];
  return kind === "number" ? numberOperators : textOperators;
}

export const smartSorts = {
  title: "Title",
  artist: "Artist",
  album: "Album and track order",
  year: "Year",
  duration: "Duration",
  added: "Date added",
  firstPlayed: "First played",
  lastPlayed: "Last played",
  playCount: "Lifetime plays",
  shuffled: "Stable shuffled order",
} as const;
export type SmartRule = {
  field: SmartField;
  operator: SmartOperator;
  value?: string | number;
  values?: string[];
  upper?: number;
  days?: number;
};
export type SmartGroup = { mode: "all" | "any" | "none"; rules: (SmartRule | SmartGroup)[] };
export type SmartDefinition = {
  version: 1;
  group: SmartGroup;
  sort: { field: keyof typeof smartSorts; descending: boolean }[];
  limit?: number;
};
export type SmartStatus = "ready" | "pending" | "missing-source";
export type SmartState = {
  definition: SmartDefinition;
  entries: { id: string; path: string }[];
  lastUpdated: number;
  status: SmartStatus;
};
export type SmartChoices = Partial<Record<SmartField, { value: string; label: string }[]>>;
export type SmartPreview = {
  total: number;
  count: number;
  paths: string[];
  missingSources: string[];
  nextUpdate?: number;
};
export const dayMs = 86_400_000;
export const isGroup = (node: SmartRule | SmartGroup): node is SmartGroup => "rules" in node;
export const noRuleValue = (operator: SmartOperator) => ["missing", "yes", "no"].includes(operator);
export const usesRuleList = (operator: SmartOperator) =>
  operator === "oneOf" || operator === "noneOf";
export const normalizeSmartText = (value: string) => value.normalize("NFC").trim().toLowerCase();
export const newSmartRule = (): SmartRule => ({ field: "title", operator: "contains", value: "" });
export const newSmartDefinition = (): SmartDefinition => ({
  version: 1,
  group: { mode: "all", rules: [newSmartRule()] },
  sort: [{ field: "title", descending: false }],
});

export function localDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(0, 0, 0, 0);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
    ? date
    : undefined;
}

export function validSmartRule(node: SmartRule) {
  const positive = (n: unknown) => Number.isSafeInteger(n) && Number(n) > 0;
  const number = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (
    !Object.prototype.hasOwnProperty.call(smartFields, node.field) ||
    !operatorsFor(node.field).includes(node.operator)
  )
    return false;
  if (noRuleValue(node.operator)) return true;
  if (usesRuleList(node.operator))
    return (
      Array.isArray(node.values) &&
      node.values.length > 0 &&
      node.values.length <= 100 &&
      node.values.every(
        (value) => typeof value === "string" && !!value.trim() && value.length <= 4096,
      )
    );
  const kind = smartFields[node.field][1];
  if (kind === "window" && (!positive(node.days) || node.days! > 36_500)) return false;
  if (kind === "number" || kind === "window")
    return (
      number(node.value) &&
      (node.operator !== "between" || (number(node.upper) && node.upper! >= Number(node.value)))
    );
  if (node.operator === "within") return positive(node.value) && Number(node.value) <= 36_500;
  if (typeof node.value !== "string" || !node.value.trim() || node.value.length > 4096)
    return false;
  return kind !== "date" || !!localDate(node.value);
}

export function validSmartDefinition(input: unknown): input is SmartDefinition {
  if (!input || typeof input !== "object") return false;
  const definition = input as SmartDefinition;
  let count = 0;
  const valid = (node: SmartGroup | SmartRule, depth: number): boolean => {
    if (!node || typeof node !== "object" || depth > 12 || ++count > 300) return false;
    if (isGroup(node))
      return (
        ["all", "any", "none"].includes(node.mode) &&
        Array.isArray(node.rules) &&
        node.rules.length > 0 &&
        node.rules.every((child) => valid(child, depth + 1))
      );
    return validSmartRule(node);
  };
  return (
    definition.version === 1 &&
    !!definition.group &&
    typeof definition.group === "object" &&
    isGroup(definition.group) &&
    valid(definition.group, 0) &&
    Array.isArray(definition.sort) &&
    definition.sort.length > 0 &&
    definition.sort.length <= Object.keys(smartSorts).length &&
    definition.sort.every(
      (sort) =>
        sort &&
        Object.prototype.hasOwnProperty.call(smartSorts, sort.field) &&
        typeof sort.descending === "boolean",
    ) &&
    (definition.limit === undefined ||
      (Number.isSafeInteger(definition.limit) && definition.limit > 0))
  );
}

export function smartRules(group: SmartGroup): SmartRule[] {
  return group.rules.flatMap((rule) => (isGroup(rule) ? smartRules(rule) : [rule]));
}
