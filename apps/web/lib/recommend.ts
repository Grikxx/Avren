import type { Library, Track } from "./catalog";

// Tags describe the small bundled catalog. User-supplied YouTube songs also
// contribute artist, channel and title tokens, without sending a profile out.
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
export function moods(t: Track) {
  return tags[t.id]?.split(" ") ?? [];
}
function features(t: Track) {
  const artist = t.artist
    .toLowerCase()
    .replace(/(vevo| - topic)$/, "")
    .trim();
  const terms =
    (artist + " " + t.title.toLowerCase()).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const words = terms.filter(
    (w) =>
      ![
        "the",
        "and",
        "feat",
        "official",
        "lyric",
        "lyrics",
        "video",
        "audio",
        "music",
        "remastered",
      ].includes(w),
  );
  return [
    ...new Set([
      "artist/" + artist,
      ...words,
      ...(tags[t.id]?.split(" ") ?? []),
    ]),
  ];
}

// Multinomial naive Bayes. Learn two smoothed token distributions from the
// listener's weighted feedback and the catalog. Rank by log likelihood ratio.
export function recommend(library: Library, catalog: Track[]) {
  const hidden = new Set(library.hidden?.map((t) => t.id));
  catalog = catalog.filter((t) => !hidden.has(t.id));
  const { likes, history, playlists } = library;
  const vocabulary = new Set<string>();
  function learn(samples: [Track, number][]) {
    const counts = new Map<string, number>();
    let total = 0;
    for (const [track, weight] of samples)
      for (const feature of features(track)) {
        vocabulary.add(feature);
        counts.set(feature, (counts.get(feature) ?? 0) + weight);
        total += weight;
      }
    return (key: string) =>
      ((counts.get(key) ?? 0) + 1) / (total + vocabulary.size);
  }
  if (
    !library.artists?.length &&
    !history.length &&
    !likes.length &&
    !playlists.some((p) => p.tracks.length)
  )
    return catalog.slice(0, 18);
  const personal = learn([
    ...catalog
      .filter((t) => library.artists?.includes(t.artist))
      .map((t): [Track, number] => [t, 2]),
    ...likes.map((t): [Track, number] => [t, 4]),
    ...history.map((t, i): [Track, number] => [t, 2 * Math.exp(-i / 10)]),
    ...playlists.flatMap((p) => p.tracks.map((t): [Track, number] => [t, 1])),
  ]);
  const background = learn(catalog.map((t) => [t, 1]));
  function score(t: Track) {
    const tokens = features(t);
    const relevance =
      tokens.reduce(
        (sum, f) => sum + Math.log(personal(f) / background(f)),
        0,
      ) / Math.sqrt(tokens.length);
    return (
      relevance -
      (history.slice(0, 8).some((i) => i.id === t.id) ? 4 : 0) -
      (likes.some((i) => i.id === t.id) ? 2 : 0)
    );
  }
  return catalog
    .map((track) => ({ track, score: score(track) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 18)
    .map((i) => i.track);
}
