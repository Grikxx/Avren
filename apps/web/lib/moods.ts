import type { Library, Track } from "./catalog";

// Mood filters for the bundled catalog.
const tags: Record<string, string> = {
  fHI8X4OXluQ: "synth pop upbeat",
  XXYlFuWEuKI: "pop synth mellow",
  "JZjAg6fK-BQ": "rap rnb",
  VafTMsrnSTU: "pop dance upbeat",
  "2SUwOgmvzK4": "psychedelic alternative rock",
  pFptt7Cargc: "psychedelic dance rock",
  "2g5xkLqIElU": "psychedelic pop dance",
  uzS3WG6__G4: "rnb mellow soul",
  LDY_XyxBu8A: "rnb mellow soul",
  "6ONRf7h3Mdk": "rap trap upbeat",
  V9PVRfjEBTI: "pop alternative mellow",
  "l08Zw-RY__Q": "alternative mellow",
  e_AZJzYe7CU: "synth alternative",
  "5GJWxDKyk3A": "alternative rock",
  H5v3kku4y6Q: "pop synth upbeat",
  "eVli-tstM5E": "pop dance upbeat",
  bpOSxM0rNPM: "alternative rock",
};
export function moods(t: Pick<Track, "id">) {
  return tags[t.id]?.split(" ") ?? [];
}

// Additional cues for the small bundled fallback, separate from taste
// learning. Personal playlist and track matches take precedence.
const cues: Record<string, string> = {
  fHI8X4OXluQ: "upbeat run drive morning",
  XXYlFuWEuKI: "sad heartbreak nostalgic",
  "JZjAg6fK-BQ": "confident gym motivated",
  VafTMsrnSTU: "dance party evening",
  "2SUwOgmvzK4": "nostalgic drive afternoon",
  pFptt7Cargc: "focus dance dreamy",
  "2g5xkLqIElU": "chill afternoon evening",
  uzS3WG6__G4: "romantic calm cozy sleep dreamy",
  LDY_XyxBu8A: "romantic chill night mellow",
  "6ONRf7h3Mdk": "gym party angry motivated",
  V9PVRfjEBTI: "hopeful romantic happy cozy",
  "l08Zw-RY__Q": "sad lonely sleep rain",
  e_AZJzYe7CU: "focus dreamy night",
  "5GJWxDKyk3A": "angry heartbreak",
  H5v3kku4y6Q: "upbeat morning nostalgic",
  "eVli-tstM5E": "happy confident morning",
  bpOSxM0rNPM: "drive lonely",
};

// These are manual choices. "Right now" is the only mix that switches
// automatically. Queries are sent to a provider only when the mix is opened.
export const moodMixes = [
  { id: "gym", name: "Gym", group: "Activities", query: "gym workout high energy hits", energy: "high",
    note: "Driving beats for your workout.", tags: ["trap", "rap", "dance", "upbeat", "rock"],
    clue: /\b(gym|workout|training|lifting|cardio|fitness|hiit)\b/i },
  { id: "morning", name: "Morning", group: "Time of day", query: "morning feel good upbeat pop", energy: "mid",
    note: "Bright pop and easy rhythms to start the day.", tags: ["pop", "upbeat", "synth"],
    clue: /\b(morning|sunrise|breakfast|wake up|coffee)\b/i },
  { id: "afternoon", name: "Afternoon", group: "Time of day", query: "afternoon indie focus groove", energy: "mid",
    note: "Indie grooves and a steady pace for the afternoon.", tags: ["psychedelic", "alternative", "synth", "dance"],
    clue: /\b(afternoon|lunch|daytime|groove)\b/i },
  { id: "night", name: "Night", group: "Time of day", query: "late night mellow rnb lofi", energy: "low",
    note: "Mellow R&B and slower songs to wind down.", tags: ["mellow", "soul", "rnb"],
    clue: /\b(night|midnight|after hours|nocturnal|wind down)\b/i },
  { id: "happy", name: "Happy", group: "Feelings", query: "happy feel good sunny pop hits", energy: "high",
    note: "Bright hooks and a little bounce.", tags: ["upbeat", "dance", "pop"],
    clue: /\b(happy|joy|smile|feel[ -]?good|sunshine|good vibes|cheerful)\b/i },
  { id: "sad", name: "Sad", group: "Feelings", query: "sad emotional songs soft ballads", energy: "low",
    note: "Quiet ballads and songs for a good cry.", tags: ["mellow", "alternative", "soul"],
    clue: /\b(sad|sadness|tears|cry|crying|sorrow|melancholy|blue|emotional)\b/i },
  { id: "calm", name: "Calm", group: "Feelings", query: "calm peaceful acoustic soft piano", energy: "low",
    note: "Gentle melodies and room to breathe.", tags: ["soul", "mellow", "synth"],
    clue: /\b(calm|peaceful|peace|soothing|serene|relax|meditation|meditate)\b/i },
  { id: "romantic", name: "Romantic", group: "Feelings", query: "romantic love songs slow dance", energy: "low",
    note: "Love songs for two.", tags: ["rnb", "soul", "pop"],
    clue: /\b(romantic|romance|love songs?|in love|date night|kiss|valentine)\b/i },
  { id: "heartbreak", name: "Heartbreak", group: "Feelings", query: "heartbreak breakup songs moving on", energy: "low",
    note: "From missing someone to moving on.", tags: ["alternative", "mellow", "rnb"],
    clue: /\b(heartbreak|heartbroken|broken heart|break[ -]?up|moving on|lost love)\b/i },
  { id: "nostalgic", name: "Nostalgic", group: "Feelings", query: "nostalgic throwback pop classics", energy: "mid",
    note: "Familiar songs and throwback favorites.", tags: ["synth", "pop", "rock"],
    clue: /\b(nostalgic|nostalgia|throwbacks?|memories|oldies|retro|childhood|classics|old school)\b/i },
  { id: "hopeful", name: "Hopeful", group: "Feelings", query: "hopeful uplifting songs brighter days", energy: "mid",
    note: "Warm voices and melodies that build.", tags: ["pop", "soul", "upbeat"],
    clue: /\b(hope|hopeful|uplifting|better days|new beginnings|healing|optimism)\b/i },
  { id: "lonely", name: "Lonely", group: "Feelings", query: "lonely introspective indie ballads", energy: "low",
    note: "Intimate songs for time on your own.", tags: ["mellow", "alternative", "psychedelic"],
    clue: /\b(lonely|alone|solitude|loneliness|missing you|on my own)\b/i },
  { id: "angry", name: "Angry", group: "Feelings", query: "angry rock rap rage anthems", energy: "high",
    note: "Heavy guitars and hard beats to let off steam.", tags: ["rock", "trap", "rap"],
    clue: /\b(angry|anger|rage|furious|mad|frustrated|let it out)\b/i },
  { id: "confident", name: "Confident", group: "Feelings", query: "confidence empowering hip hop pop anthems", energy: "high",
    note: "Bold verses and big choruses.", tags: ["rap", "rnb", "upbeat"],
    clue: /\b(confident|confidence|boss|fearless|empowered|unstoppable|self love)\b/i },
  { id: "dreamy", name: "Dreamy", group: "Feelings", query: "dreamy ethereal dream pop", energy: "low",
    note: "Hazy vocals and floating synths.", tags: ["psychedelic", "synth", "mellow"],
    clue: /\b(dreamy|dreams?|daydream|ethereal|floating|hazy|stargazing)\b/i },
  { id: "cozy", name: "Cozy", group: "Feelings", query: "cozy acoustic indie coffeehouse", energy: "low",
    note: "Soft, warm songs for staying in.", tags: ["soul", "mellow", "alternative"],
    clue: /\b(cozy|cosy|coffeehouse|cafe|comfort|fireplace|warmth)\b/i },
  { id: "upbeat", name: "Upbeat", group: "Energy", query: "upbeat pop high tempo hits", energy: "high",
    note: "Quick rhythms that keep things moving.", tags: ["upbeat", "pop", "dance", "synth"],
    clue: /\b(upbeat|energetic|energi[sz]e|high energy|pump up)\b/i },
  { id: "party", name: "Party", group: "Energy", query: "party club hits sing along", energy: "high",
    note: "Crowd favorites with big hooks.", tags: ["dance", "rap", "trap", "upbeat"],
    clue: /\b(party|club|celebration|celebrate|pre[ -]?game|festive)\b/i },
  { id: "dance", name: "Dance", group: "Energy", query: "dance floor house disco music", energy: "high",
    note: "Four on the floor and a steady groove.", tags: ["dance", "synth", "psychedelic"],
    clue: /\b(dance|dancing|disco|house music|edm|dancefloor)\b/i },
  { id: "motivated", name: "Motivated", group: "Energy", query: "motivational songs power anthems", energy: "high",
    note: "A strong beat for the next push.", tags: ["rap", "upbeat", "rock"],
    clue: /\b(motivated|motivation|motivational|hustle|grind|inspiration|victory)\b/i },
  { id: "chill", name: "Chill", group: "Energy", query: "chill laid back lofi beats", energy: "low",
    note: "Easy grooves for doing very little.", tags: ["rnb", "psychedelic", "mellow"],
    clue: /\b(chill|chilling|chillout|lo[ -]?fi|laid back|downtime)\b/i },
  { id: "mellow", name: "Mellow", group: "Energy", query: "mellow soft soul easy listening", energy: "low",
    note: "Soft vocals and unhurried soul.", tags: ["mellow", "rnb", "soul"],
    clue: /\b(mellow|soft|gentle|smooth|easy listening|slow jams?)\b/i },
  { id: "focus", name: "Focus", group: "Activities", query: "focus study instrumental lofi", energy: "low",
    note: "Steady tracks for study and deep work.", tags: ["synth", "psychedelic", "mellow"],
    clue: /\b(focus|study|studying|concentration|deep work|coding|reading|instrumental)\b/i },
  { id: "run", name: "Running", group: "Activities", query: "running cardio fast paced pop", energy: "high",
    note: "A brisk tempo to match your stride.", tags: ["upbeat", "synth", "dance", "rock"],
    clue: /\b(run|running|jogging|marathon|sprint|cardio)\b/i },
  { id: "drive", name: "Road trip", group: "Activities", query: "road trip driving singalong hits", energy: "mid",
    note: "Windows down, sing along.", tags: ["rock", "pop", "psychedelic", "upbeat"],
    clue: /\b(road trip|drive|driving|highway|travel|car ride|cruising)\b/i },
  { id: "rain", name: "Rainy day", group: "Activities", query: "rainy day acoustic indie chill", energy: "low",
    note: "Reflective songs for a rainy afternoon.", tags: ["alternative", "mellow", "synth"],
    clue: /\b(rain|rainy|raining|monsoon|storm|drizzle)\b/i },
  { id: "sleep", name: "Sleep", group: "Activities", query: "sleep restful piano ambient lullabies", energy: "low",
    note: "Gentle songs for the end of the day.", tags: ["mellow", "soul"],
    clue: /\b(sleep|sleepy|sleeping|bedtime|lullaby|goodnight|restful)\b/i },
  { id: "evening", name: "Evening", group: "Time of day", query: "evening sunset smooth soul mix", energy: "mid",
    note: "Smooth grooves as the sun goes down.", tags: ["soul", "psychedelic", "rnb", "dance"],
    clue: /\b(evening|sunset|golden hour|dusk|after work)\b/i },
] as const;

export type MoodMix = typeof moodMixes[number];
export type MoodId = MoodMix["id"];

const hours: Partial<Record<MoodId, [number, number]>> = {
  morning: [5, 11], afternoon: [11, 17], evening: [17, 22], night: [22, 5],
};

export function moodTracks(mix: MoodMix, library: Library, pool: Track[]) {
  const scores = new Map<string, number>();
  const candidates = new Map<string, Track>();
  const add = (track: Track, score: number) => {
    if (!score) return;
    candidates.set(track.id, track);
    scores.set(track.id, (scores.get(track.id) ?? 0) + score);
  };
  for (const p of library.playlists) {
    if (p.kind === "podcast" || !mix.clue.test(p.name)) continue;
    for (const t of p.tracks) add(t, 40);
  }
  const recent = new Set<string>();
  const range = hours[mix.id];
  if (range) {
    const [start, end] = range;
    for (const event of (library.listens ?? []).slice(0, 500)) {
      if (event.feedback === "skipped") continue;
      const hour = new Date(event.at).getHours();
      if (start < end ? hour >= start && hour < end : hour >= start || hour < end) recent.add(event.id);
    }
  }
  const unique = new Map([...pool, ...library.likes, ...library.history,
    ...library.playlists.flatMap(p => p.kind === "podcast" ? [] : p.tracks)].map(t => [t.id, t]));
  for (const t of unique.values()) {
    const tags = moods(t);
    const points = mix.tags.reduce((sum, tag, i) => sum + (tags.includes(tag) ? 5 - i : 0), 0);
    const matches = cues[t.id]?.split(" ").includes(mix.id);
    const title = mix.clue.test(t.title + " " + (t.album || ""));
    add(t, points + (matches ? 8 : 0) + (recent.has(t.id) ? 12 : 0) + (title ? 14 : 0));
  }
  return [...candidates.values()].sort((a, b) => scores.get(b.id)! - scores.get(a.id)!);
}
