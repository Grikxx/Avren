// The first option is the device default. Keep unknown preferences from
// becoming CSS classes when older clients read newer settings.
export const choices = {
  // Player & Now Playing
  player: ["Classic", "Floating", "Compact", "Studio", "Pill", "Minimal"],
  controls: ["Round", "Square", "Outline", "Pill", "Minimal"],
  seek: ["Line", "Bold", "Bars", "Glow", "Thin"],
  artwork: ["Vinyl", "Cover", "Sleeve", "Framed", "Floating", "Full"],
  miniArt: ["Rounded", "Circle", "Sharp", "Hidden"],
  ambient: ["Soft", "Vivid", "Subtle", "Off"],
  spinSpeed: ["Normal", "Slow", "Fast", "Paused"],
  lyricsSize: ["Standard", "Small", "Large", "Huge"],

  // Colors & Surfaces
  accent: [
    "Theme", "Cherry", "Amber", "Mint", "Sky", "Lilac", "Rose",
    "Coral", "Gold", "Lime", "Teal", "Indigo", "Crimson", "Peach", "Cyan",
  ],
  backdrop: ["Glow", "Aurora", "Flat", "Mesh", "Radial", "Noise"],
  surface: ["Standard", "Deep", "Elevated", "Tinted", "Outline"],
  contrast: ["Normal", "High", "Soft"],
  saturation: ["Normal", "Vibrant", "Muted"],
  shadows: ["Soft", "Bold", "None"],
  borders: ["Subtle", "Crisp", "None"],

  // Typography
  titles: ["Modern", "Serif", "Mono", "Display", "Soft", "Tight"],
  bodyFont: ["System", "Rounded", "Serif", "Mono"],
  headingWeight: ["Bold", "Medium", "Heavy"],
  caseStyle: ["Normal", "Caps", "Lower"],
  text: ["Standard", "Small", "Large", "XL"],
  spacing: ["Normal", "Tight", "Wide"],

  // Layout & Chrome
  navigation: ["Labels", "Slim", "Icons", "Floating"],
  corners: ["Soft", "Sharp", "Round", "Pill"],
  dialogs: ["Tinted", "Glass", "Solid", "Blur"],
  width: ["Standard", "Wide", "Focused", "Full"],
  gap: ["Normal", "Tight", "Airy"],
  header: ["Standard", "Compact", "Floating", "Minimal"],

  // Motion & Effects
  transition: ["Slide", "Fade", "Zoom", "Instant"],
  searching: ["Wave", "Shimmer", "Minimal"],
  animSpeed: ["Normal", "Snappy", "Relaxed"],
  hoverEffect: ["Lift", "Scale", "Glow", "None"],
  blurQuality: ["Normal", "Rich", "Off"],

  // Home & Library
  spotlight: ["Full", "Compact", "Tall", "Hidden"],
  shortcuts: ["Artwork", "Simple", "Pills", "Hidden"],
  first: ["Recent", "Playlists", "Likes"],
  recent: ["Covers", "Rows", "Hidden"],
  library: ["Grid", "Large", "Rows", "Compact"],
  density: ["Standard", "Compact", "Roomy", "Cozy"],
  thumbnails: ["Soft", "Square", "Disc", "Rounded"],
  numbers: ["Animated", "Plain", "Hidden"],
  plays: ["Visible", "Hidden"],
  cardHover: ["Zoom", "Tilt", "None"],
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

export const rowHeights: Record<Preferences["density"], number> = {
  Standard: 68,
  Compact: 54,
  Roomy: 82,
  Cozy: 74,
};
export const defaults = readAppearance(null);

export const designPresets: { name: string; note: string; swatch: string; patch: Partial<Preferences> }[] = [
  { name: "Avren Classic", note: "Balanced default", swatch: "#ff6479", patch: { ...defaults } },
  { name: "Midnight Neon", note: "Aurora + glow seek", swatch: "#69c6ff", patch: {
    accent: "Sky", backdrop: "Aurora", surface: "Deep", seek: "Glow", player: "Floating",
    controls: "Round", artwork: "Vinyl", corners: "Round", ambient: "Vivid", shadows: "Bold",
  }},
  { name: "Minimal Clean", note: "Flat, airy & calm", swatch: "#94a3b8", patch: {
    backdrop: "Flat", surface: "Standard", borders: "Subtle", shadows: "None",
    player: "Minimal", controls: "Minimal", seek: "Thin", ambient: "Off", shortcuts: "Simple",
    corners: "Soft", density: "Cozy",
  }},
  { name: "Warm Vinyl", note: "Amber analog feel", swatch: "#ffb55d", patch: {
    accent: "Amber", backdrop: "Radial", titles: "Serif", artwork: "Sleeve", spinSpeed: "Slow",
    player: "Studio", corners: "Soft", ambient: "Soft", controls: "Round",
  }},
  { name: "Glass Studio", note: "Frosted translucent", swatch: "#c3a1ff", patch: {
    accent: "Lilac", backdrop: "Mesh", dialogs: "Glass", blurQuality: "Rich",
    player: "Floating", navigation: "Floating", header: "Floating", corners: "Round",
    shadows: "Soft", ambient: "Vivid",
  }},
  { name: "Compact Pro", note: "Maximum density", swatch: "#4be3ba", patch: {
    accent: "Mint", density: "Compact", library: "Compact", player: "Compact",
    navigation: "Slim", spotlight: "Compact", header: "Compact", gap: "Tight",
    text: "Small", corners: "Sharp", thumbnails: "Square",
  }},
  { name: "Retro Terminal", note: "Mono & crisp edges", swatch: "#a3e635", patch: {
    accent: "Lime", titles: "Mono", bodyFont: "Mono", corners: "Sharp", seek: "Bars",
    controls: "Square", borders: "Crisp", shadows: "None", backdrop: "Noise",
    thumbnails: "Square", navigation: "Slim",
  }},
  { name: "Editorial", note: "Magazine serif style", swatch: "#ff92ce", patch: {
    accent: "Rose", titles: "Serif", bodyFont: "Serif", headingWeight: "Medium",
    spotlight: "Tall", library: "Large", density: "Roomy", artwork: "Framed",
    corners: "Soft", ambient: "Subtle", gap: "Airy",
  }},
  { name: "Ocean Calm", note: "Cool teal & soft blur", swatch: "#2dd4bf", patch: {
    accent: "Teal", backdrop: "Aurora", surface: "Tinted", controls: "Pill",
    seek: "Line", corners: "Pill", shortcuts: "Pills", animSpeed: "Relaxed",
    transition: "Fade",
  }},
  { name: "Soft Peach", note: "Warm & gentle UI", swatch: "#fda4af", patch: {
    accent: "Peach", contrast: "Soft", saturation: "Muted", backdrop: "Radial",
    artwork: "Floating", corners: "Round", shadows: "Soft", text: "Large",
  }},
  { name: "Cinema Dark", note: "Full-bleed immersion", swatch: "#e11d48", patch: {
    accent: "Crimson", surface: "Deep", backdrop: "Flat", artwork: "Full",
    ambient: "Vivid", shadows: "Bold", lyricsSize: "Large", width: "Full",
    controls: "Outline",
  }},
  { name: "High Contrast", note: "Bold & ultra sharp", swatch: "#22d3ee", patch: {
    accent: "Cyan", contrast: "High", borders: "Crisp", shadows: "None",
    headingWeight: "Heavy", text: "Large", seek: "Bold", controls: "Outline",
    corners: "Sharp",
  }},
];
