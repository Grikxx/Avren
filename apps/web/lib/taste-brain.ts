import { groupSongs, sourcesOf } from "./recordings";
// Avren Taste Brain — pure TS hybrid ranker & DSP transition planner:
//   - Reciprocal Rank Fusion (RRF)
//   - Marsaglia-Tsang Gamma / Beta Thompson Sampling bandit
//   - Maximal Marginal Relevance (MMR) diversity re-ranking
//   - Camelot wheel harmonic distance & Hamiltonian flow sort
//   - Live Vibe Slider scoring (<5ms local re-rank)
import type { Track } from "./catalog";
import { mainArtist, normalized } from "./credits";

export type AudioMeta = {
  bpm?: number;
  camelot?: string;
  energy?: number;
  loudness?: number;
  tags?: string[];
  year?: number;
};

export type VibeControls = {
  /** 0 = pure comfort/familiar, 1 = maximum discovery/diversity */
  explore: number;
  /** 0 = calm/ambient, 1 = high energy, null = ignore */
  energy: number | null;
  /** target BPM or null = ignore */
  bpm: number | null;
  /** true = sort queue smoothly by BPM, energy & Camelot key */
  harmonicFlow: boolean;
};

export const defaultVibe: VibeControls = {
  explore: 0.35,
  energy: null,
  bpm: null,
  harmonicFlow: true,
};

// Reciprocal Rank Fusion across heterogeneous retrieval channels.
export function reciprocalRankFusion(
  lists: { tracks: Track[]; weight?: number; label?: string }[],
  k = 60,
): { track: Track; score: number; sources: string[] }[] {
  const byId = new Map<string, Track>();
  for (const group of groupSongs(lists.flatMap(list => list.tracks))) {
    for (const copy of sourcesOf(group)) byId.set(copy.id, group);
  }
  const fused = new Map<string, { track: Track; score: number; sources: Set<string> }>();
  for (const list of lists) {
    const w = list.weight ?? 1;
    const seen = new Set<string>();
    list.tracks.forEach(row => {
      const track = byId.get(row.id) ?? row;
      const key = track.id;
      const rank = seen.size;
      if (seen.has(key)) return;
      seen.add(key);
      const contrib = w / (k + rank + 1);
      const existing = fused.get(key);
      if (existing) {
        existing.score += contrib;
        if (list.label) existing.sources.add(list.label);
      } else {
        const sources = new Set<string>();
        if (list.label) sources.add(list.label);
        fused.set(key, { track, score: contrib, sources });
      }
    });
  }
  return [...fused.values()]
    .map((entry) => {
      // Consensus boost when surfaced independently by 2+ channels
      const boost = entry.sources.size >= 2 ? 1 + 0.15 * Math.min(3, entry.sources.size - 1) : 1;
      return { track: entry.track, score: entry.score * boost, sources: [...entry.sources] };
    })
    .sort((a, b) => b.score - a.score);
}

// Fast standard normal via Box-Muller using a supplied RNG (deterministic in tests).
function sampleNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

// Marsaglia-Tsang Gamma(shape, 1) sampler for shape > 0.
export function sampleGamma(shape: number, rng: () => number = Math.random): number {
  if (shape <= 0) return 0;
  if (shape < 1) {
    const u = Math.max(1e-12, rng());
    return sampleGamma(shape + 1, rng) * Math.pow(u, 1 / shape);
  }
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (let i = 0; i < 64; i++) {
    let x: number;
    let v: number;
    do {
      x = sampleNormal(rng);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rng();
    if (u < 1 - 0.0331 * x * x * x * x) return d * v;
    if (Math.log(Math.max(1e-12, u)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
  return d;
}

// Thompson Sampling Beta(alpha, beta) posterior draw.
export function sampleBeta(alpha: number, beta: number, rng: () => number = Math.random): number {
  const a = Math.max(0.1, alpha);
  const b = Math.max(0.1, beta);
  const x = sampleGamma(a, rng);
  const y = sampleGamma(b, rng);
  return x + y > 0 ? x / (x + y) : 0.5;
}

// Circular Camelot wheel harmonic distance: 0 = identical, 1 = smooth mix, 6 = clash.
export function camelotDistance(a?: string, b?: string): number {
  if (!a || !b) return 2;
  const ma = a.match(/^(\d{1,2})([AB])$/);
  const mb = b.match(/^(\d{1,2})([AB])$/);
  if (!ma || !mb) return 2;
  const na = Number(ma[1]);
  const nb = Number(mb[1]);
  const raw = Math.abs(na - nb);
  const wheel = Math.min(raw, 12 - raw);
  const modePenalty = ma[2] === mb[2] ? 0 : 1;
  return wheel + modePenalty;
}

// Maximal Marginal Relevance (MMR) balancing relevance vs. artist/tag diversity.
export function mmrSelect<T extends { track: Track; score: number }>(
  candidates: T[],
  topN: number,
  lambda = 0.7,
  metaMap?: Map<string, AudioMeta>,
): T[] {
  if (candidates.length <= 1 || topN <= 0) return candidates.slice(0, Math.max(0, topN));
  const maxScore = Math.max(...candidates.map((c) => Math.abs(c.score)), 1e-6);
  const remaining = [...candidates];
  const selected: T[] = [];
  const artists = new Map(candidates.map(({ track }) => [track, normalized(mainArtist(track.artist))]));

  const similarity = (a: Track, b: Track) => {
    const artistA = artists.get(a);
    const artistB = artists.get(b);
    if (artistA && artistA === artistB) return 1;
    const ma = metaMap?.get(a.id);
    const mb = metaMap?.get(b.id);
    if (ma?.tags?.length && mb?.tags?.length) {
      const sa = new Set(ma.tags);
      let shared = 0;
      for (const t of mb.tags) if (sa.has(t)) shared++;
      if (shared) return Math.min(0.85, shared / Math.max(sa.size, mb.tags.length));
    }
    return 0;
  };

  while (selected.length < topN && remaining.length) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i]!;
      const rel = item.score / maxScore;
      let maxSim = 0;
      for (let j = Math.max(0, selected.length - 6); j < selected.length; j++) {
        const s = similarity(item.track, selected[j]!.track);
        if (s > maxSim) maxSim = s;
      }
      // Hard extra nudge against immediate back-to-back same artist
      const prev = selected.at(-1)?.track;
      const repeatPenalty =
        prev && artists.get(prev) === artists.get(item.track) ? 0.5 : 0;
      const val = lambda * rel - (1 - lambda) * maxSim - repeatPenalty;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    selected.push(remaining.splice(bestIdx, 1)[0]!);
  }
  return selected;
}

// Greedy Hamiltonian flow sort minimizing BPM, Camelot key, and energy jumps.
export function harmonicFlowSort(tracks: Track[], metaMap: Map<string, AudioMeta>): Track[] {
  if (tracks.length <= 2) return tracks;
  const remaining = [...tracks];
  const ordered: Track[] = [remaining.shift()!];
  const stepCost = (a: Track, b: Track) => {
    const ma = metaMap.get(a.id);
    const mb = metaMap.get(b.id);
    const sameArtist = normalized(mainArtist(a.artist)) === normalized(mainArtist(b.artist)) ? 3 : 0;
    if (!ma || !mb) return sameArtist + 1.5;
    const bpmDiff = ma.bpm && mb.bpm ? Math.min(2, Math.abs(ma.bpm - mb.bpm) / 20) : 0.6;
    const keyDiff = camelotDistance(ma.camelot, mb.camelot) / 6;
    const energyDiff = ma.energy != null && mb.energy != null ? Math.abs(ma.energy - mb.energy) * 1.5 : 0.3;
    return sameArtist + bpmDiff + keyDiff + energyDiff;
  };
  while (remaining.length) {
    const last = ordered.at(-1)!;
    let bestIdx = 0;
    let bestCost = Infinity;
    const window = Math.min(remaining.length, 8);
    for (let i = 0; i < window; i++) {
      const c = stepCost(last, remaining[i]!);
      if (c < bestCost) {
        bestCost = c;
        bestIdx = i;
      }
    }
    ordered.push(remaining.splice(bestIdx, 1)[0]!);
  }
  return ordered;
}

// Apply Live Vibe Sliders in <5ms locally without touching the network.
export function vibeMatchBonus(meta: AudioMeta | undefined, vibe: VibeControls): number {
  let bonus = 0;
  if (vibe.energy != null && meta?.energy != null) {
    bonus += (1 - Math.abs(vibe.energy - meta.energy)) * 1.8 - 0.5;
  }
  if (vibe.bpm != null && meta?.bpm != null) {
    const diff = Math.abs(vibe.bpm - meta.bpm);
    const halfDouble = Math.min(diff, Math.abs(vibe.bpm - meta.bpm * 2), Math.abs(vibe.bpm * 2 - meta.bpm));
    bonus += Math.max(-0.8, 1.4 - halfDouble / 18);
  }
  return bonus;
}

export function reasonBadge(sources: string[], meta?: AudioMeta): string {
  const parts: string[] = [];
  if (sources.length >= 2) parts.push(`${sources.length} sources agree`);
  else if (sources[0]) parts.push(sources[0]);
  if (meta?.tags?.[0]) parts.push(meta.tags[0]);
  if (meta?.bpm) parts.push(`${Math.round(meta.bpm)} BPM`);
  if (meta?.camelot) parts.push(meta.camelot);
  return parts.join(" · ");
}

// Safe equal-power crossfade curve helper (constant perceived loudness).
export function equalPowerCurve(steps = 64, direction: "in" | "out"): Float32Array {
  const curve = new Float32Array(steps);
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    curve[i] = direction === "in" ? Math.sin(t * 0.5 * Math.PI) : Math.cos(t * 0.5 * Math.PI);
  }
  return curve;
}

// Clamped DJ beat-match tempo ratio (never stretches beyond ±6% to avoid artifacts).
export function beatMatchRatio(fromBpm?: number, toBpm?: number, maxShift = 0.06): number {
  if (!fromBpm || !toBpm || fromBpm < 50 || toBpm < 50) return 1;
  const ratio = fromBpm / toBpm;
  return Math.abs(1 - ratio) <= maxShift ? ratio : 1;
}
