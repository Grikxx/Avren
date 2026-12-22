import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Explore } from "./explore";
import { Podcast, DiscAlbum, Disc3, ListMusic, Music2, RefreshCw, Users } from "lucide-react";
import { api } from "@/lib/api";
import type { Track } from "@/lib/catalog";
import {
  collectionSources,
  rankCollections,
  type CollectionPick,
  type Discovery,
  type CollectionKind,
} from "@/lib/discover";
import type { taste } from "@/lib/recommend";
import { useStudio } from "@/lib/studio";

const categories = [
  ["song", "Songs", Music2],
  ["artist", "Artists", Users],
  ["album", "Albums", Disc3],
  ["ep", "EPs", DiscAlbum],
  ["playlist", "Playlists", ListMusic],
  ["podcast", "Podcasts", Podcast],
] as const;

export function MixBrowser({
  children,
  songs,
  seeds,
  profile,
  pending,
  rotation,
}: {
  children: ReactNode;
  songs: Track[];
  seeds: Pick<Track, "id" | "artist">[];
  profile: ReturnType<typeof taste>;
  pending: boolean;
  rotation: number;
}) {
  const { navigate, importPlaylist, library, owner, setCategory } = useStudio();
  const [kind, choose] = useState<CollectionKind | "song" | "ep" | "podcast">("song");
  const [revision, refresh] = useState(0);
  const [response, fill] = useState<{ key: string; groups: Discovery[] }>();
  const sources = useMemo(
    () => collectionSources(seeds, songs),
    [seeds, songs],
  );
  const key = JSON.stringify([owner, sources, revision]);
  const loading =
    kind !== "song" && kind!=="ep" && kind!=="podcast" && !pending && sources.length > 0 && response?.key !== key;
  useEffect(() => {
    if (!loading) return;
    const abort = new AbortController();
    let disposed = false;
    const timer = setTimeout(() => abort.abort(), 10000);
    // Each lookup returns all three categories. Switching tabs reuses the result.
    void Promise.all(
      sources.map(async (source) => ({
        source,
        items: await api<CollectionPick[]>(
          "discover",
          { id: source.id },
          abort.signal,
        ).catch(() => []),
      })),
    ).then((groups) => {
      clearTimeout(timer);
      if (!disposed) fill({ key, groups });
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      abort.abort();
    };
  }, [loading, key, sources]);
  const items = useMemo(
    () =>
      kind === "song" || kind==="ep" || kind==="podcast"
        ? []
        : rankCollections(
            kind,
            library,
            profile,
            response?.key === key ? response.groups : [],
            songs,
            rotation + revision * 101,
          ),
    [kind, library, profile, response, key, songs, rotation, revision],
  );
  const label = categories.find(([id]) => id === kind)![1];
  return (
    <>
      <div
        className="mix-tabs"
        role="group"
        aria-label="Recommendation categories"
      >
        {categories.map(([id, name, Icon]) => (
          <button
            key={id}
            aria-pressed={id === kind}
            onClick={() => choose(id)}
          >
            <Icon aria-hidden="true" />
            {name}
          </button>
        ))}
      </div>
      {kind === "song" ? (
        children
      ) : kind==="ep" || kind==="podcast" ? (
        <>
          <div className="section-title">
            <h2>Explore {kind==="ep"?"EPs":"podcasts"}</h2>
            <button onClick={()=>{ setCategory(kind);navigate("search"); }}>Search {label}</button>
          </div>
          <Explore category={kind}/>
        </>
      ) : (
        <>
          <div className="section-title">
            <h2>{label} for you</h2>
            <button
              disabled={loading || pending}
              onClick={() => refresh((value) => value + 1)}
            >
              <RefreshCw /> Refresh
            </button>
          </div>
          <div className="mix-note" role="status">
            {pending || loading
              ? "Finding " + label.toLowerCase() + "…"
              : !items.length
                ? "No new " +
                  label.toLowerCase() +
                  " available. Try refreshing."
                : !seeds.length
                  ? "Like songs or follow artists to personalize these picks."
                  : "Inspired by " + sources.map((s) => s.artist).join(" · ")}
          </div>
          {!pending && !loading && (
            <div className={"mix-grid " + kind}>
              {items.map((item) => (
                <button
                  key={item.id}
                  className="mix-pick"
                  onClick={() => {
                    if (kind === "playlist") importPlaylist(item.id);
                    else navigate(kind + "-" + item.id);
                  }}
                >
                  <img draggable={false}
                    src={item.coverUrl}
                    alt=""
                    loading="lazy"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (img.getAttribute("src") !== "/art/records.jpg")
                        img.src = "/art/records.jpg";
                    }}
                  />
                  <span className="labels">
                    <b dir="auto">{item.title}</b>
                    <small dir="auto">
                      {item.subtitle ||
                        (kind === "playlist"
                          ? "Preview playlist"
                          : "View album")}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
