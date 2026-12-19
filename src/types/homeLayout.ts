export const HOME_SECTION_LABELS = {
  pinned: "Pinned Playlists",
  recent: "Recently Played",
  "most-played": "Most Played",
  "popular-artists": "Most Popular Artists",
  "never-played": "Never Played",
  statistics: "Statistics",
} as const;

export type HomeSectionId = keyof typeof HOME_SECTION_LABELS;
export type HomeSection = { id: HomeSectionId; visible: boolean };
export type HomePreferences = { homeSections: HomeSection[]; pinnedPlaylistIds: string[] };

export const DEFAULT_HOME_SECTIONS: HomeSection[] = (
  Object.keys(HOME_SECTION_LABELS) as HomeSectionId[]
).map((id) => ({ id, visible: true }));

export function normalizeHomePreferences(input: {
  homeSections?: unknown;
  pinnedPlaylistIds?: unknown;
}): HomePreferences {
  const sections = new Map<HomeSectionId, HomeSection>();
  if (Array.isArray(input.homeSections)) {
    for (const section of input.homeSections) {
      if (
        section &&
        typeof section.id === "string" &&
        typeof section.visible === "boolean" &&
        Object.prototype.hasOwnProperty.call(HOME_SECTION_LABELS, section.id) &&
        !sections.has(section.id)
      ) {
        sections.set(section.id, { id: section.id, visible: section.visible });
      }
    }
  }
  for (const section of DEFAULT_HOME_SECTIONS) {
    if (!sections.has(section.id)) sections.set(section.id, section);
  }
  const pins = Array.isArray(input.pinnedPlaylistIds)
    ? input.pinnedPlaylistIds.filter(
        (id): id is string => typeof id === "string" && /^[\w-]+$/.test(id),
      )
    : [];
  return { homeSections: [...sections.values()], pinnedPlaylistIds: [...new Set(pins)] };
}
