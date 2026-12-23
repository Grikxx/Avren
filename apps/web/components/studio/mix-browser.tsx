import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowUpRight, Podcast, DiscAlbum, Disc3, ListMusic, Music2, RefreshCw,
  Search, Users,
} from "lucide-react";
import { api } from "@/lib/api";
import { collectionKind, type Track, type SearchCategory } from "@/lib/catalog";
import { mainArtist } from "@/lib/credits";
import {
  collectionSources,
  rankCollections,
  type CollectionPick,
  type Discovery,
} from "@/lib/discover";
import type { taste } from "@/lib/recommend";
import { useStudio } from "@/lib/studio";
import { CoverImage } from "./artwork";

const categories = [
  ["song", "Songs", Music2],
  ["artist", "Artists", Users],
  ["album", "Albums", Disc3],
  ["ep", "EPs", DiscAlbum],
  ["playlist", "Playlists", ListMusic],
  ["podcast", "Podcasts", Podcast],
] as const;
const topics = {
  ep: ["Indie pop", "Electronic", "R&B", "Acoustic", "Hip hop"],
  podcast: ["Music interviews", "Culture", "True crime", "Comedy", "Science"],
};

type SearchHit = Omit<CollectionPick, "subtitle" | "kind"> & { artist: string; kind?: string };

async function searchShelf(kind: "ep" | "podcast", query: string, signal: AbortSignal) {
  const rows = await api<SearchHit[]>("search", { query, kind }, signal);
  return rows.flatMap((row): CollectionPick[] => {
    // A provider search can include singles, episodes or similarly named albums.
    if (kind === "ep" ? !/^MPRE[\w-]{6,86}$/.test(row.id) : !/^MPSPPL[\w-]{6,84}$/.test(row.id)) return [];
    if (row.kind && row.kind !== kind) return [];
    return [{ ...row, kind, subtitle: row.artist }];
  });
}

const MIX_CACHE_TTL = 6 * 60 * 60_000;
const mixMemory = new Map<string, { at: number; groups: Discovery[]; failed: boolean }>();
function readMixCache(key: string): { groups: Discovery[]; failed: boolean } | undefined {
  const mem = mixMemory.get(key);
  if (mem && Date.now() - mem.at < MIX_CACHE_TTL) return mem;
  try {
    const raw = localStorage.getItem("avren-mix-cache-" + key);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { at?: number; groups?: Discovery[]; failed?: boolean };
    if (parsed?.at && Array.isArray(parsed.groups) && Date.now() - parsed.at < MIX_CACHE_TTL) {
      const entry = { at: parsed.at, groups: parsed.groups, failed: !!parsed.failed };
      mixMemory.set(key, entry);
      return entry;
    }
  } catch { /* Ignore corrupt/unavailable storage */ }
}
function writeMixCache(key: string, groups: Discovery[], failed: boolean) {
  if (failed && !groups.some((g) => g.items.length)) return;
  const entry = { at: Date.now(), groups, failed };
  if (mixMemory.size >= 40) mixMemory.delete(mixMemory.keys().next().value!);
  mixMemory.set(key, entry);
  try {
    localStorage.setItem("avren-mix-cache-" + key, JSON.stringify(entry));
  } catch { /* Storage full */ }
}

export function MixBrowser({
  children, songs, seeds, profile, pending, rotation,
}: {
  children: ReactNode;
  songs: Track[];
  seeds: Pick<Track, "id" | "artist">[];
  profile: ReturnType<typeof taste>;
  pending: boolean;
  rotation: number;
}) {
  const { navigate, importPlaylist, library, owner, setCategory, page, revision: sync } = useStudio();
  const [kind, choose] = useState<SearchCategory>("song");
  const [revision, refresh] = useState(0);
  const [topic, setTopic] = useState("");
  const [response, fill] = useState<{ key: string; groups: Discovery[]; failed: boolean; done?: boolean }>();
  const sources = useMemo(() => collectionSources(seeds, songs), [seeds, songs]);
  const special = kind === "ep" || kind === "podcast" ? kind : null;
  const queries = useMemo(() => {
    if (!special) return [];
    if (topic) return [special === "ep" ? topic + " EP" : topic];
    const artists = new Set([...seeds, ...sources].map(s => mainArtist(s.artist)).filter(s => s.length > 1));
    const genre = [...profile.styles].filter(([style, n]) => n > 0 && !["upbeat","mellow"].includes(style))
      .sort((a, b) => b[1] - a[1])[0]?.[0]?.replace("rnb", "R&B");
    if (special === "ep") {
      const style = genre || topics.ep[revision % topics.ep.length]!;
      return [...artists].slice(0, 3).concat(style + " EP");
    }
    const show = library.playlists.find(p => collectionKind(p) === "podcast")?.name;
    const artist = [...artists][0];
    return [...new Set([
      show || (artist && artist + " interview"),
      genre ? genre + " music" : "Music interviews",
      topics.podcast[(revision + 1) % topics.podcast.length],
    ].filter((q): q is string => !!q && q.length > 1))];
  }, [special, topic, profile, seeds, sources, library.playlists, revision]);

  // Music shelves share one lookup per recording. EP and show searches are
  // independent of the related-song fetch, including for a follow with no ID.
  const key = JSON.stringify([owner, sync, revision, special, special ? queries : sources]);
  const waiting = !special && pending;
  const cachedMix = useMemo(() => (kind !== "song" && revision === 0 ? readMixCache(key) : undefined), [kind, key, revision]);
  const currentMix = response?.key === key ? response : cachedMix;
  const loading = kind !== "song" && !waiting && !currentMix;
  const needsFetch = kind !== "song" && !waiting && !cachedMix && !(response?.key === key && response.done);
  useEffect(() => {
    if (!needsFetch) return;
    const abort = new AbortController();
    const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(12000)]);
    let failed = false;
    const requests = special
      ? queries.map(artist => ({ id: "", artist }))
      : sources;
    const partial: Discovery[] = [];
    void Promise.all(requests.map(async source => {
      try {
        const items = special
          ? await searchShelf(special, source.artist, signal)
          : await api<CollectionPick[]>("discover", { id: source.id }, signal);
        const group = { source, items };
        if (!abort.signal.aborted && items.length) {
          partial.push(group);
          fill({ key, groups: [...partial], failed: false });
        }
        return group;
      } catch {
        failed = true;
        return { source, items: [] };
      }
    })).then(groups => {
      if (!abort.signal.aborted) {
        writeMixCache(key, groups, failed);
        fill({ key, groups, failed, done: true });
      }
    });
    return () => abort.abort();
  }, [needsFetch, key, sources, queries, special]);
  const items = useMemo(() => (kind === "song" || kind === "all") ? [] : rankCollections(
    kind, library, profile, currentMix?.groups ?? [], songs, rotation + revision * 101,
  ), [kind, library, profile, currentMix, songs, rotation, revision]);
  const label = categories.find(([id]) => id === kind)![1];
  const busy = waiting || loading;
  if (page !== "suggestions") return null;
  return (
    <section className="discovery">
      <header className="discover-head">
        <h1>Suggestions</h1>
        <div className="mix-tabs" role="group" aria-label="Recommendation categories">
          {categories.map(([id, name, Icon]) => (
            <button key={id} aria-pressed={id === kind} onClick={() => {
              if (id !== kind) { choose(id); setTopic(""); }
            }}>
              <Icon aria-hidden="true" />{name}
            </button>
          ))}
        </div>
      </header>
      {kind === "song" ? children : (
        <>
          <div className="release-intro">
            <div>
              <h2>{topic ? topic + (special === "ep" ? " EPs" : " podcasts") : label + " for you"}</h2>
              <p role="status">
                {busy ? "Finding " + label.toLowerCase() + "…"
                  : !items.length ? currentMix?.failed
                    ? "Can’t reach the catalog. Refresh to try again."
                    : "No new " + label.toLowerCase() + " available. Try refreshing."
                  : topic ? items.length + " picks"
                  : special === "podcast" ? "Based on " + queries.join(" · ")
                  : seeds.length ? "Inspired by " + seeds.map(s => s.artist).join(" · ")
                  : "Like songs or follow artists to personalize these picks."}
              </p>
            </div>
            <button aria-label="Refresh" title="Refresh" disabled={busy} onClick={() => refresh(n => n + 1)}><RefreshCw /></button>
            <button aria-label={"Search " + label} title={"Search " + label} onClick={() => { setCategory(kind); navigate("search"); }}><Search /></button>
          </div>
          {special && (
            <div className="mix-filters" role="group" aria-label={label + " topics"}>
              {["", ...topics[special]].map(t => (
                <button key={t} aria-pressed={topic === t} onClick={() => setTopic(t)}>{t || "For you"}</button>
              ))}
            </div>
          )}
          <div className={"mix-grid " + kind} aria-busy={busy}>
            {busy ? Array.from({length: 6}, (_, i) => <i key={i} className="pick-skeleton" />) :
              items.map(item => (
                <button key={item.id} className="mix-pick" onClick={() => {
                  if (kind === "playlist") importPlaylist(item.id);
                  else navigate(kind + "-" + item.id);
                }}>
                  <span className="pick-art">
                    <CoverImage url={item.coverUrl || "/art/records.jpg"} size={512}/>
                    <i><ArrowUpRight /></i>
                  </span>
                  <span className="labels">
                    <b dir="auto">{item.title}</b>
                    <small dir="auto">{[item.subtitle, item.year].filter(Boolean).join(" · ") || "View " + kind}</small>
                  </span>
                </button>
              ))}
          </div>
        </>
      )}
    </section>
  );
}
