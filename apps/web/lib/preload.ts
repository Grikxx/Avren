import { api } from "./api";
import type { Track, SearchCategory } from "./catalog";
import { loadLyrics, preloadLyrics, type LyricSheet } from "./lyric-lookup";

// One instance per signed-in listener. Foreground requests can join a warm
// request without either consumer cancelling the other one's response.
export class Preloads {
  private searches = new Map<string, { until: number; rows: Promise<Track[]> }>();
  private lyrics = new Map<string, Promise<LyricSheet>>();
  private warming?: { key: string; sheet: Promise<LyricSheet | undefined> };
  private lifetime = new AbortController();

  dispose() {
    this.lifetime.abort();
    this.lifetime = new AbortController();
    this.searches.clear();
    this.lyrics.clear();
    this.warming = undefined;
  }

  search(query: string, kind: SearchCategory, id?: string) {
    const reqKind = kind === "all" ? "song" : kind;
    const key = JSON.stringify([query.trim().toLowerCase(), reqKind, id]);
    const prior = this.searches.get(key);
    if (prior && prior.until > Date.now()) return prior.rows;
    if (this.searches.size >= 24) this.searches.delete(this.searches.keys().next().value!);
    const rows = api<Track[]>("search", { query: query.trim(), kind: reqKind, id },
      AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(12000)]));
    this.searches.set(key, { until: Date.now() + 300000, rows });
    const forget = () => {
      if (this.searches.get(key)?.rows === rows) this.searches.delete(key);
    };
    void rows.then(results => { if (!results.length) forget(); }, forget);
    return rows;
  }

  warmSheet(track: Track, owner: string) {
    const key = owner + "/" + track.id + "/" + track.duration;
    if (this.warming?.key === key || this.lyrics.has(key)) return;
    const signal = AbortSignal.any([this.lifetime.signal, AbortSignal.timeout(4500)]);
    const sheet = preloadLyrics(track, owner, signal).catch(() => undefined);
    this.warming = { key, sheet };
  }

  sheet(track: Track, owner: string) {
    const key = owner + "/" + track.id + "/" + track.duration;
    const prior = this.lyrics.get(key);
    if (prior) return prior;
    const signal = this.lifetime.signal;
    const warm = this.warming?.key === key ? this.warming.sheet : undefined;
    const sheet = Promise.resolve(warm)
      .then(hit => hit ?? loadLyrics(track, owner, false, AbortSignal.any([signal, AbortSignal.timeout(12000)])))
      .finally(() => {
        if (this.lyrics.get(key) === sheet) this.lyrics.delete(key);
      });
    this.lyrics.set(key, sheet);
    return sheet;
  }
}
