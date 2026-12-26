// The first option is the device default. Keep unknown preferences from
// becoming CSS classes when older clients read newer settings.
export const choices = {
  player: ["Classic", "Floating", "Compact", "Studio"],
  controls: ["Round", "Square", "Outline", "Diamond"],
  seek: ["Line", "Wave", "Bold", "Bars", "Dots"],
  artwork: ["Vinyl", "Cover", "Sleeve", "Disc", "Print"],
  miniart: ["Soft", "Square", "Circle", "Hidden"],
  minitext: ["Both", "Title", "Artist"],
  minicolor: ["Default", "Accent", "Solid", "Ink"],
  playtint: ["Default", "Accent", "Mono"],
  tracktime: ["Duration", "Remaining", "Hidden"],
  scrubber: ["Default", "Pin", "Block", "Hidden"],
  progress: ["Accent", "Mono", "Sunset", "Ocean"],
  transport: ["Classic", "Fine", "Heavy"],

  ambiance: ["Artwork", "Glow", "Solid"],
  coversize: ["Full", "Medium", "Small"],
  halo: ["Shadow", "Neon", "None"],
  jacket: ["Default", "Square", "Round", "Arch"],
  treatment: ["Original", "Mono", "Warm", "Vivid"],
  songalign: ["Start", "Center", "End"],
  titlesize: ["Standard", "Small", "Large"],
  credits: ["Subtle", "Accent", "Bright"],
  tools: ["Default", "Minimal", "Outlined"],
  clockface: ["Standard", "Digital", "Bold"],

  accent: ["Theme", "Cherry", "Amber", "Mint", "Sky", "Lilac", "Rose", "Peach", "Lime", "Gold", "Plum", "Ice", "Coral", "Orchid", "Ocean", "Teal", "Pearl", "Cobalt", "Melon", "Sage", "Flame", "Neon", "Lavender", "Sand"],
  backdrop: ["Glow", "Aurora", "Flat", "Grid", "Dusk", "Dots"],
  corners: ["Soft", "Sharp", "Round"],
  dialogs: ["Tinted", "Glass", "Solid"],
  contrast: ["Balanced", "High", "Gentle"],
  depth: ["Default", "Black", "Slate"],
  dividers: ["Default", "Strong", "None"],
  panels: ["Neutral", "Tinted", "Bright"],
  primary: ["Default", "Pill", "Block"],
  icons: ["Default", "Light", "Bold"],

  titles: ["Modern", "Serif", "Mono", "System"],
  headingweight: ["Default", "Book", "Black"],
  headingcase: ["Original", "Upper", "Lower"],
  headingsize: ["Default", "Small", "Large"],
  bodyfont: ["Default", "System", "Serif", "Mono"],
  rowweight: ["Default", "Light", "Heavy"],
  tracking: ["Default", "Tight", "Wide"],
  numerals: ["Default", "Mono", "Lining"],

  navigation: ["Labels", "Slim", "Icons"],
  indicator: ["Default", "Pill", "Dot", "None"],
  navsurface: ["Default", "Raised", "Tinted"],
  navicons: ["Standard", "Small", "Large"],
  logo: ["Default", "Accent", "Minimal"],
  badge: ["Default", "Square", "Outline"],
  margins: ["Default", "Narrow", "Wide"],
  searchshape: ["Default", "Square", "Pill"],
  chips: ["Default", "Square", "Round"],
  headings: ["Plain", "Marked", "Lined"],

  transition: ["Slide", "Fade", "Zoom", "Lift", "Instant"],
  entrance: ["Glide", "Rise", "Snap", "None"],
  change: ["Slide", "Fade", "Flip", "None"],
  reveal: ["Ripple", "Together", "None"],
  searching: ["Wave", "Shimmer", "Minimal"],
  press: ["Default", "Soft", "Still"],
  spin: ["Normal", "Slow", "Still"],
  pulse: ["On", "Off"],
  pace: ["Normal", "Quick", "Slow"],

  spotlight: ["Full", "Compact", "Hidden"],
  shortcuts: ["Artwork", "Simple", "Hidden"],
  recent: ["Covers", "Rows", "Hidden"],
  first: ["Recent", "Playlists", "Likes"],
  shelfsize: ["Default", "Small", "Large"],
  shelfgap: ["Default", "Narrow", "Wide"],
  shelfshape: ["Default", "Square", "Circle", "Arch"],
  quickshape: ["Default", "Round", "Square"],
  captions: ["Start", "Center", "End"],
  likeshelf: ["Auto", "Show", "Hidden"],
  listshelf: ["Show", "Hidden"],

  library: ["Grid", "Large", "Rows"],
  density: ["Standard", "Compact", "Roomy"],
  text: ["Standard", "Small", "Large"],
  thumbnails: ["Soft", "Square", "Disc"],
  numbers: ["Animated", "Plain", "Hidden"],
  plays: ["Visible", "Hidden"],
  rowcover: ["Default", "Small", "Hidden"],
  separators: ["None", "Solid", "Dashed"],
  rowstyle: ["Plain", "Striped", "Cards"],
  current: ["Default", "Tint", "Stripe"],
  duration: ["Default", "Visible", "Hidden"],
  thumbnailtone: ["Original", "Mono", "Vivid"],
  tiles: ["Default", "Outline", "Accent"],

  lyricsize: ["Default", "Small", "Large"],
  lyricfont: ["Default", "Serif", "Mono"],
  lyricspace: ["Default", "Tight", "Wide"],
  lyricweight: ["Default", "Light", "Black"],
  lyricalign: ["Start", "Center", "End"],
  lyricfade: ["Soft", "Dim", "Clear"],
  highlight: ["Default", "Accent", "Mono", "Marker"],
  lyricbg: ["Artwork", "Glow", "Solid"],
  lyriccase: ["Original", "Upper", "Lower"],
  edges: ["Fade", "Clear"],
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
