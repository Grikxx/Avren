// The first option is the device default. Keep unknown preferences from
// becoming CSS classes when older clients read newer settings.
export const choices = {
  player: ["Classic", "Floating", "Compact", "Studio"],
  controls: ["Round", "Square", "Outline"],
  seek: ["Line", "Bold", "Bars"],
  artwork: ["Vinyl", "Cover", "Sleeve"],
  accent: ["Theme", "Cherry", "Amber", "Mint", "Sky", "Lilac", "Rose"],
  backdrop: ["Glow", "Aurora", "Flat"],
  titles: ["Modern", "Serif", "Mono"],
  corners: ["Soft", "Sharp", "Round"],
  dialogs: ["Tinted", "Glass", "Solid"],
  navigation: ["Labels", "Slim", "Icons"],
  transition: ["Slide", "Fade", "Instant"],
  searching: ["Wave", "Shimmer", "Minimal"],
  spotlight: ["Full", "Compact", "Hidden"],
  shortcuts: ["Artwork", "Simple", "Hidden"],
  recent: ["Covers", "Rows", "Hidden"],
  first: ["Recent", "Playlists", "Likes"],
  library: ["Grid", "Large", "Rows"],
  density: ["Standard", "Compact", "Roomy"],
  text: ["Standard", "Small", "Large"],
  thumbnails: ["Soft", "Square", "Disc"],
  numbers: ["Animated", "Plain", "Hidden"],
  plays: ["Visible", "Hidden"],
} as const;
export type Choice = keyof typeof choices;
export type Preferences = { [K in Choice]: typeof choices[K][number] };

export function readAppearance(raw: string | null): Preferences {
  let saved: Partial<Preferences> = {};
  try {
    saved = JSON.parse(raw || "{}") ?? {};
  } catch {
    // A malformed record should not prevent the player from opening.
  }
  return Object.fromEntries((Object.keys(choices) as Choice[]).map((key) => {
    const options: readonly string[] = choices[key];
    return [key, options.find(value => value === saved[key]) ?? options[0]];
  })) as Preferences;
}

export const rowHeights = { Standard: 68, Compact: 56, Roomy: 82 };
export const defaults = readAppearance(null);
