import { useState, useEffect, useMemo, useRef } from "react";
import {
  ArrowUpRight,CircleMinus,
  AudioLines,
  ChevronRight,
  Import, Plus, FolderOpen, ChevronLeft, Users, Compass,
  Ellipsis,
  Heart,
  ListMusic,
  Pause,
  Play,
  History,
  SquarePlay,
  RefreshCw,
  Brain,
  BoomBox, CassetteTape, Clapperboard, Guitar, Orbit, HandMetal,
  Coffee, Dumbbell, Headphones, Sunset, Piano,
  SlidersHorizontal,
  Sparkles,
  ThumbsUp,
  ThumbsDown,
  VolumeX,
  X,
} from "lucide-react";
import {
  isAlbum, isPlaylist, releaseLabel, type ReleaseKind, type SearchCategory,
  time,
  tracks,
  videoId,
  playlistId,
  type Track,
} from "@/lib/catalog";
import { topSongs } from "@/lib/listening";
import {
  artistSeeds,
  explore,
  mixSeeds,
  moods,
  recommend,
  replay,
  rotationFor,
  taste,
  type Related,
} from "@/lib/recommend";
import { mmrSelect, reciprocalRankFusion } from "@/lib/taste-brain";
import { useStudio } from "@/lib/studio";
import { automatic } from "@/lib/audio-cache";
import { api, message } from "@/lib/api";
import { ShareButton } from "./social";
import {ContinuousList} from "./list-tools";
import { ArtistLinks, Artists, FollowButton, SongInfo } from "./artists";
import {Artwork,CoverImage,RecordDisc,PlaylistArt} from "./artwork";
import { Explore } from "./explore";
import { StylePicker, styleName } from "./style-picker";
import { StationList } from "./song-mixes";
import { MixBrowser } from "./mix-browser";
import { TasteInspector } from "./taste-inspector";
import { fuzzySearchLibrary } from "@/lib/fuzzy-search";
import {
  clearSearchClientCache,
  fetchSuggestions,
  fetchUnifiedSearch,
  MOOD_TILES,
  peekUnifiedSearch,
  rememberArtistNameHint,
  type UnifiedRow,
  type UnifiedSearchResponse,
} from "@/lib/search-client";
import { isTrackQuarantined } from "@/lib/use-player";
import { clearRecEngineCache, deviceRecFeed } from "@/lib/rec-engine";
import { hasLocalMetaBridge } from "@/lib/device-meta";
import seedCatalog from "@/lib/seed-catalog.json";

export function Like({ track }: { track: Track }) {
  const { like, likedIds } = useStudio();
  const saved = likedIds.has(track.id);
  return (
    <button
      title={saved ? "Unlike" : "Like"}
      aria-pressed={saved}
      className={saved ? "accent" : ""}
      onClick={() => like(track)}
    >
      <Heart size={19} fill={saved ? "currentColor" : "none"} />
    </button>
  );
}

export function Row({
  track,
  list,
  index,
}: {
  track: Track;
  list: Track[];
  index?: number;
}) {
  const { music, menu, page, removeOne, removeLabel, navigate, design } = useStudio();
  const active = music.state.track.id === track.id;
  const playing = active && music.state.playing;
  return (
    <div className={"track-row " + (playing ? "playing" : "")}>
      {index!=null && <span className="track-no" aria-hidden="true">{playing && design.numbers==="Animated"?<span className="equal-bars"><i/><i/><i/><i/></span>:index+1}</span>}
      <SongInfo
        track={track}
        counts
        onHover={music.warm}
        onClick={() =>
          active
            ? music.toggle()
            : music.play(track, list, page === "suggestions")
        }
      >
        <span className="thumbnail">
          <Artwork track={track}/>
          {playing ? (
            <Pause fill="currentColor" />
          ) : (
            <Play fill="currentColor" />
          )}
        </span>
      </SongInfo>
      {index!=null && <div className="credits">
        {track.albumId && track.album ? <button onClick={()=>navigate("album-"+track.albumId)}>{track.album}</button> : <span>{track.album || "—"}</span>}
      </div>}
      <Like track={track} />
      <time>{track.duration ? time(track.duration) : "–:––"}</time>
      {removeLabel && index!=null && <button className="remove-track" title={removeLabel} aria-label={removeLabel+" · "+track.title} onClick={()=>removeOne(track)}><CircleMinus/></button>}
      <button title={"Options for " + track.title} onClick={() => menu(track)}><Ellipsis size={18}/></button>
    </div>
  );
}

export function SongList({list,numbered=false}:{list:Track[];numbered?:boolean}) {
  const { rowHeight } = useStudio();
  return <ContinuousList items={list} height={rowHeight} className={"song-list"+(numbered?" numbered":"")}>
    {(track,i)=><Row key={track.id} track={track} list={list} index={numbered?i:undefined}/>}
  </ContinuousList>;
}

function Shelf({ items }: { items: Track[] }) {
  const { music, menu } = useStudio();
  return (
    <div className="covers">
      {items.slice(0,6).map((t) => {
        const same = music.state.track.id === t.id;
        const playing = same && music.state.playing;
        return (
          <article key={t.id} className="cover">
            <button
              onClick={() => (same ? music.toggle() : music.play(t, items))}
              onPointerEnter={() => music.warm(t)}
              onPointerLeave={() => music.warm()}
              title={t.title + " · " + t.artist}
            >
              <span className="art">
                <Artwork track={t} size={512}/>
                <span className={playing ? "show" : ""}>
                  {playing ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </span>
              </span>
              <span className="labels">
                <b className={playing ? "accent" : ""}>{t.title}</b>
              </span>
            </button>
            <small className="cover-artists"><ArtistLinks track={t} /></small>
            <button
              title={"More for " + t.title}
              className="cover-more"
              onClick={() => menu(t)}
            >
              <Ellipsis size={18} />
            </button>
          </article>
        );
      })}
    </div>
  );
}
export function QuickLinks(){
  const {library,navigate,downloads}=useStudio();
  const links=[
    ["liked","Liked Songs",library.likes.length,"song"],
    ["artists","Followed artists",library.artists?.length || 0,"artist"],
    ["albums","Albums",library.playlists.filter(isAlbum).length,"album"],
    ["downloads","Downloads",downloads.items.filter(i=>i.pinned).length,"song"]
  ] as const;
  return <div className="quick-links">{links.map(([id,title,count,label])=>
    <button key={id} onClick={()=>navigate(id)} aria-label={"Open "+title}>
      <span><b>{title}</b><small>{count} {label}{count===1?"":"s"}</small></span>
      <i aria-hidden="true"/>
    </button>)}</div>;
}

function Spotlight(){
  const {music,library,navigate,open,user,importPlaylist,motion,design}=useStudio();
  function designCover(item:Track){
    return <>{design.artwork !== "Cover" && <RecordDisc track={item}/>}
      {design.artwork !== "Vinyl" && <Artwork track={item} className="record-cover" size={1080}/>}</>;
  }
  const {track,playing,position}=music.state;
  const last=track.id ? track : library.history[0];
  const same=track.id===last?.id;
  const [slide,setSlide]=useState(0);
  const jam=slide===1;
  const collection=slide===2;
  const playingSlide=slide===0 && last;
  const slides=["Your music","Jam with friends","Import playlists"];
  const title=jam?"In good company.":collection?"Bring your playlists.":last?.title || "Your music.";
  return <section className={"feature slide-"+slide+(playingSlide?" personal":"")} aria-label="Spotlight" onPointerMove={e=>{
    if(!motion || e.pointerType!=="mouse")return;
    const bounds=e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--x",((e.clientX-bounds.x)/bounds.width-.5)*-10+"px");
    e.currentTarget.style.setProperty("--y",((e.clientY-bounds.y)/bounds.height-.5)*-10+"px");
  }}>
    <div className="feature-scene" key={slide}>
      {!playingSlide && <img draggable={false} className="feature-photo" alt="" fetchPriority="high" src={jam?"/art/concert.jpg":collection?"/art/records.jpg":"/art/horizon.jpg"}/>}
      {playingSlide && <><img draggable={false} className="feature-wash" alt="" src={last.coverUrl}/><div className="feature-art">{designCover(last)}</div></>}
      <div className="feature-copy">
        <div className="eyebrow">{jam?<Users/>:<AudioLines/>}
          {jam?"Avren Jam":collection?"Your library":last?(same&&playing?"Now playing":"Last played"):user?"Welcome, "+user.name:"Welcome to Avren"}
        </div>
        <h1 className={title.length>22?"long-title":""} title={title}>{title}</h1>
        <p>{jam?"Start a shared queue and listen together.":collection?"Import from Spotify, YouTube Music or a file.":last ? <ArtistLinks track={last} /> : "Play your favorites. Discover a new sound."}</p>
        <div className="hero-actions">
          {jam?<button className="primary" onClick={()=>open(user?"jam":"account")}><AudioLines/>Open Jam</button>:
           collection?<button className="primary" onClick={()=>importPlaylist()}><Import/>Import playlist</button>:
           last?<button className="primary" onClick={()=>same?music.toggle():music.play(last,library.history)}>
             {same&&playing?<Pause fill="currentColor"/>:<Play fill="currentColor"/>}
             {same&&playing?"Pause":same && position>0?"Resume":"Play again"}
           </button>:<button className="primary" onClick={()=>navigate("suggestions")}><Compass/>Explore music</button>}
          {!!playingSlide && <button className="hero-link" onClick={()=>navigate("history")}>History <ArrowUpRight/></button>}
          {!last && !slide && <button className="hero-link" onClick={()=>importPlaylist()}><Import/>Import playlist</button>}
        </div>
      </div>
    </div>
    <div className="feature-nav">
      {slides.map((s,i)=><button key={s} aria-label={"Show "+s} aria-pressed={slide===i} onClick={()=>setSlide(i)}><i/></button>)}
      <button className="round" aria-label="Previous spotlight" onClick={()=>setSlide((slide+2)%3)}><ChevronLeft/></button>
      <button className="round" aria-label="Next spotlight" onClick={()=>setSlide((slide+1)%3)}><ChevronRight/></button>
    </div>
  </section>
}

export function Home() {
  const {navigate,account,library,select,open,design}=useStudio();
  const lists=library.playlists.filter(isPlaylist).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
  return <>
    {account.notice && <p className="notice">{account.notice}</p>}
    {design.spotlight !== "Hidden" && <Spotlight/>}
    {design.shortcuts !== "Hidden" && <><div className="section-title"><h2>Quick access</h2>
      <button onClick={()=>navigate("library")}>Your library <ChevronRight/></button>
    </div>
    <QuickLinks/></>}
    <div className="home-sections">
    {design.recent !== "Hidden" && !!library.history.length && <section className="home-recent">
      <div className="section-title"><h2>Recently played</h2>
        <button onClick={()=>navigate("history")}>View all <ChevronRight/></button></div>
      {design.recent === "Covers" ? <Shelf items={library.history}/> : <div className="song-list">{library.history.slice(0,6).map(t=><Row key={t.id} track={t} list={library.history}/>)}</div>}
    </section>}
    {lists.length ? <section className="home-lists">
      <div className="section-title"><h2>Your playlists</h2><button onClick={()=>navigate("library")}>View all <ChevronRight/></button></div>
      <div className="personal-lists">{lists.slice(0,6).map(p=><button key={p.id} onClick={()=>navigate(p.id)}><PlaylistArt entry={p}/><span className="labels"><b>{p.name}</b><small>{p.tracks.length} {p.tracks.length===1?"song":"songs"}</small></span><ChevronRight/></button>)}</div>
      </section> : !library.history.length && <section>
      <div className="section-title"><h2>Build your library</h2></div>
      <div className="personal-lists start">
        <button onClick={()=>{select(null);open("new")}}><Plus/><span className="labels"><b>Create a playlist</b><small>Start with a blank playlist</small></span><ChevronRight/></button>
        <button onClick={()=>navigate("local")}><FolderOpen/><span className="labels"><b>Local files</b><small>Play music on this device</small></span><ChevronRight/></button>
        <button onClick={()=>navigate("chat")}><Users/><span className="labels"><b>Add friends</b><small>Share music and listen together</small></span><ChevronRight/></button>
      </div>
    </section>}
    <section><Artists preview/></section>
    {!!library.likes.length && <section className="home-likes">
      <div className="section-title"><h2>Liked songs</h2><button onClick={()=>navigate("liked")}>View all <ChevronRight/></button></div>
      <div className="song-list">{library.likes.slice(0,6).map(t=><Row key={t.id} track={t} list={library.likes}/>)}</div>
    </section>}
    </div>
    {design.spotlight === "Hidden" && design.shortcuts === "Hidden" && !lists.length && !library.likes.length && (design.recent === "Hidden" || !library.history.length) && <QuickLinks/>}
  </>
}

// Keep the feed and category selection alive between visits, without
// keeping hidden song rows in the DOM. Only mount after audio gets priority.
export function Suggestions({ onDaily }: { onDaily: (list: Track[]) => void }) {
  const { page, user, music, incognito, owner } = useStudio();
  const [started, start] = useState(false);
  const visible = page === "suggestions";
  const { playing, buffering, track } = music.state;
  useEffect(() => {
    if (started) return;
    if (visible) { start(true); return; }
    if (!user || incognito || !music.sound.preload || music.sound.quality === "saver" ||
        !navigator.onLine || automatic() !== "auto" || buffering || track.id.startsWith("file:")) return;
    const timer = setTimeout(() => start(true), playing ? 1400 : 650);
    return () => clearTimeout(timer);
  }, [visible, started, user, incognito, music.sound.preload, music.sound.quality, playing, buffering, track.id]);
  return started || visible ? <Feed key={owner} onDaily={onDaily}/> : null;
}

const FEED_CACHE_TTL = 6 * 60 * 60_000;
const feedMemory = new Map<string, { at: number; groups: Related[] }>();
function readFeedCache(key: string): Related[] | undefined {
  const mem = feedMemory.get(key);
  if (mem && Date.now() - mem.at < FEED_CACHE_TTL) return mem.groups;
  try {
    const raw = localStorage.getItem("avren-feed-cache-" + key);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { at?: number; groups?: Related[] };
    if (parsed?.at && Array.isArray(parsed.groups) && Date.now() - parsed.at < FEED_CACHE_TTL) {
      feedMemory.set(key, { at: parsed.at, groups: parsed.groups });
      return parsed.groups;
    }
  } catch { /* Ignore corrupt/unavailable storage */ }
}
function writeFeedCache(key: string, groups: Related[]) {
  const entry = { at: Date.now(), groups };
  if (feedMemory.size >= 40) feedMemory.delete(feedMemory.keys().next().value!);
  feedMemory.set(key, entry);
  try {
    localStorage.setItem("avren-feed-cache-" + key, JSON.stringify(entry));
  } catch { /* Storage full; memory cache still works */ }
}

type NovaRecTrack = Track & {
  score: number;
  reason: string;
  reasonCode: string;
  channels: string[];
  fastSrc?: string;
  saavnId?: string;
};
type NovaRecResponse = {
  mode: string;
  label: string;
  bucket: string;
  tracks: NovaRecTrack[];
  sources: string[];
  generatedAt: number;
};

const MUTE_KEY = (owner: string) => "avren-muted-artists-" + owner;
const PICKER_DISMISS_KEY = (owner: string) => "avren-picker-dismissed-" + owner;
function readMutedArtists(owner: string): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(MUTE_KEY(owner)) || "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveMutedArtists(owner: string, list: string[]) {
  try { localStorage.setItem(MUTE_KEY(owner), JSON.stringify(list)); } catch { /* ignore */ }
}

function daypartShortLabel(): string {
  const h = new Date().getHours();
  if (h >= 5 && h < 11) return "Morning";
  if (h >= 11 && h < 17) return "Afternoon";
  if (h >= 17 && h < 22) return "Evening";
  return "Late Night";
}

function Feed({ onDaily }: { onDaily: (list: Track[]) => void }) {
  const { music, library: current, candidates: latest, owner, revision: sync, client, incognito, notify } = useStudio();
  const [mood, choose] = useState("");
  const [revision, refresh] = useState(0);
  const [exploreLevel, setExploreLevel] = useState(0.35);
  const [preferFast, setPreferFast] = useState(true);
  const [vibeOpen, setVibeOpen] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [mutedArtists, setMutedArtists] = useState<string[]>(() => readMutedArtists(owner));
  const [pickerDismissed, setPickerDismissed] = useState(() => {
    try { return localStorage.getItem(PICKER_DISMISS_KEY(owner)) === "1"; } catch { return false; }
  });
  const [pickedArtists, setPickedArtists] = useState<string[]>([]);
  const [fastSources, setFastSources] = useState<Map<string, string>>(() => new Map());
  const [novaData, setNovaData] = useState<{ key: string; data: NovaRecResponse }>();
  const [response, fill] = useState<{ key: string; groups: Related[]; done?: boolean }>();

  useEffect(() => {
    setMutedArtists(readMutedArtists(owner));
    try { setPickerDismissed(localStorage.getItem(PICKER_DISMISS_KEY(owner)) === "1"); } catch { setPickerDismissed(false); }
  }, [owner]);

  // Reload active Suggestions feed on pull-to-refresh (Android) or Reload button (Desktop)
  useEffect(() => {
    const onRefresh = () => {
      clearRecEngineCache();
      feedMemory.clear();
      setNovaData(undefined);
      freeze({ library: current, candidates: latest, day: rotationFor(Date.now(), false), sync });
      refresh((r) => r + 1);
    };
    window.addEventListener("avren-refresh", onRefresh);
    return () => window.removeEventListener("avren-refresh", onRefresh);
  }, [current, latest, sync]);

  const now = Date.now();
  const day = rotationFor(now, false);
  const [source, freeze] = useState({ library: current, candidates: latest, day, sync });
  const { library, candidates } = source;
  const profile = useMemo(() => taste(library), [library]);
  useEffect(() => {
    if (source.day !== day || source.sync !== sync ||
        (!profile.seeds.size && library !== current && taste(current).seeds.size)) {
      freeze({ library: current, candidates: latest, day, sync });
    }
  }, [day, sync, current, latest, library, profile, source]);
  const artists = useMemo(() => artistSeeds(profile, day), [profile, day]);
  const selected = artists.find((s) => mood === "artist/" + s.name);
  const focus = selected?.name ?? "";
  const discover = mood === "discover";
  const isDaypart = mood === "daypart";
  const isDeepCuts = mood === "deep_cuts";
  const mix = !mood || discover || isDaypart || isDeepCuts || mood.startsWith("artist/");
  const rotation =
    (artists.length ? rotationFor(now, discover) : 0) + revision * 101;
  const seeds = useMemo(
    () => mixSeeds(profile, rotation, focus),
    [profile, rotation, focus],
  );
  const [browsing, preview] = useState<Track[]>();
  const on = music.state.suggestions && music.state.playing && browsing !== music.state.queue;
  const style = !mix && mood !== "replay" ? mood : "";
  function select(value: string) {
    if (on) preview(music.state.queue);
    choose(value);
  }

  const novaMode = discover
    ? "discovery_station"
    : isDaypart
      ? "daypart"
      : isDeepCuts
        ? "deep_cuts"
        : style
          ? "style"
          : "for_you";

  const key = JSON.stringify([
    owner, style, mood, source.sync, revision,
    seeds.map(({ id, artist }) => id || artist),
    pickedArtists,
    discover,
    rotation,
  ]);
  const active = !on && mood !== "replay";
  const cachedGroups = useMemo(() => (active && revision === 0 ? readFeedCache(key) : undefined), [active, key, revision]);
  const currentGroups = response?.key === key ? response.groups : cachedGroups;
  const currentNova = novaData?.key === key ? novaData.data : undefined;
  const pending = active && !currentGroups && !currentNova;
  const needsFetch = active && !cachedGroups && !(response?.key === key && response.done);

  // Avren RecEngine v4 (on-device WebRadio + fixed Reco v1 + Artist v1 + Language Affinity).
  // Runs in <300ms with ZERO YouTube radio stalling! Falls back to /api/recommend/feed on plain browsers.
  useEffect(() => {
    if (!active || !navigator.onLine) return;
    if (currentNova && revision === 0) return;
    const abort = new AbortController();
    const seedTracks = seeds
      .filter((s) => s.id && /^[\w-]{11}$/.test(s.id))
      .slice(0, 5)
      .map((s) => {
        const hit = [...library.likes, ...library.history].find((t) => t.id === s.id);
        return { id: s.id, title: hit?.title || s.artist, artist: hit?.artist || s.artist, duration: hit?.duration };
      });
    const seedArtists = [
      ...new Set([
        ...(focus ? [focus] : []),
        ...pickedArtists,
        ...artists.slice(0, 4).map((a) => a.artist),
      ]),
    ].slice(0, 6);
    const excludeIds = [
      ...(current.hidden?.map((t) => t.id) ?? []),
      ...(discover ? current.history.slice(0, 40).map((t) => t.id) : []),
    ].slice(0, 120);

    const runRec = async () => {
      if (hasLocalMetaBridge()) {
        const local = await deviceRecFeed({
          mode: novaMode,
          seeds: seedTracks,
          seedArtists,
          excludeIds,
          mutedArtists,
          preferredTags: style ? [style === "rnb" ? "R&B" : style] : undefined,
          novelty: exploreLevel,
          limit: 28,
          signal: abort.signal,
        }).catch(() => undefined);
        if (local?.tracks?.length) {
          return { ...local, bucket: "local" } as NovaRecResponse;
        }
      }
      return api<NovaRecResponse>(
        "recommend/feed",
        {
          mode: novaMode,
          seeds: seedTracks,
          seedArtists,
          excludeIds,
          mutedArtists,
          preferredTags: style ? [style === "rnb" ? "R&B" : style] : undefined,
          novelty: exploreLevel,
          device: client === "android" ? "android" : client === "desktop" ? "desktop" : "web",
          limit: 28,
        },
        AbortSignal.any([abort.signal, AbortSignal.timeout(5500)]),
      );
    };

    void runRec()
      .then((res) => {
        if (abort.signal.aborted || !res?.tracks?.length) return;
        setNovaData({ key, data: res });
        setFastSources((old) => {
          const next = new Map(old);
          for (const t of res.tracks) {
            if (t.fastSrc) next.set(t.id, t.fastSrc);
            else if (t.source === "saavn") next.set(t.id, "saavn");
          }
          return next;
        });
      })
      .catch(() => {});
    return () => abort.abort();
  }, [active, key, novaMode, seeds, artists, focus, pickedArtists, style, mutedArtists, discover, exploreLevel, client, current.hidden, current.history, library.likes, library.history, currentNova, revision]);

  // YT related fallback ONLY when on plain browser without local bridge and RecEngine hasn't populated
  useEffect(() => {
    if (!needsFetch || hasLocalMetaBridge() || currentNova?.tracks?.length || (!seeds.length && !style)) return;
    const abort = new AbortController();
    let disposed = false;
    const timeout = setTimeout(() => abort.abort(), 5000);
    async function fromSeed({ id, artist }: { id: string; artist: string }) {
      const { signal } = abort;
      const songs = id ? await api<Track[]>("related", { id }, signal).catch(() => []) : [];
      return { seed: id || artist, songs };
    }
    const requests = style ? [] : seeds.slice(0, 2).map(fromSeed);
    const partial: Related[] = [];
    const tracked = requests.map((req) =>
      req.then((group) => {
        if (!disposed) {
          partial.push(group);
          if (group.songs.length) fill({ key, groups: [...partial] });
        }
        return group;
      }),
    );
    void Promise.all(tracked).then((groups) => {
      clearTimeout(timeout);
      if (!disposed) {
        if (groups.some((g) => g.songs.length)) writeFeedCache(key, groups);
        fill({ key, groups, done: true });
      }
    });
    return () => {
      disposed = true;
      clearTimeout(timeout);
      abort.abort();
    };
  }, [needsFetch, seeds, key, style, currentNova]);

  const listening = mood === "replay" ? current : library;
  const reasonMap = useMemo(() => {
    const m = new Map<string, NovaRecTrack>();
    for (const t of currentNova?.tracks ?? []) m.set(t.id, t);
    return m;
  }, [currentNova]);

  const mutedSet = useMemo(() => new Set(mutedArtists.map((a) => a.toLowerCase())), [mutedArtists]);
  const picks = useMemo(() => {
    if (mood === "replay")
      return topSongs(
        replay(listening.listens ?? [], taste(listening), Date.now()),
        listening,
      ).map((row) => row.track);
    const pool = mix
      ? [...tracks, ...candidates]
      : tracks.filter((t) => moods(t).includes(mood));
    const base = recommend(library, pool, {
      profile,
      rotation,
      discover,
      personalized: mix,
      focus,
      related: currentGroups ?? [],
    });
    const novaTracks = currentNova?.tracks ?? [];
    const hidden = new Set(current.hidden?.map((t) => t.id));
    const streams: { tracks: Track[]; weight: number; label: string }[] = [];
    if (novaTracks.length) streams.push({ tracks: novaTracks, weight: 2.0, label: "NovaRec" });
    if (base.length) streams.push({ tracks: base, weight: novaTracks.length ? 0.95 : 1.5, label: "Profile" });
    for (const [i, g] of (currentGroups ?? []).filter((x) => x.songs.length).entries()) {
      streams.push({ tracks: g.songs, weight: 0.75, label: "Seed " + (i + 1) });
    }
    if (!streams.length) return [];
    const fused = reciprocalRankFusion(streams);
    const clean = fused
      .filter((f) => {
        if (hidden.has(f.track.id) || isTrackQuarantined(f.track.id)) return false;
        const lead = (f.track.artist.split(",")[0] || f.track.artist).trim().toLowerCase();
        return !mutedSet.has(lead);
      })
      .map((f) => {
        const src = fastSources.get(f.track.id) ?? reasonMap.get(f.track.id)?.fastSrc;
        const fastBoost = preferFast
          ? src === "saavn" ? 1.24 : src === "audius" ? 1.14 : src && src !== "youtube" ? 1.08 : 1
          : 1;
        // Live Familiar <-> Discover local re-rank (<5ms, zero network)
        const isKnown = profile.familiar.has(f.track.artist.split(",")[0] || f.track.artist);
        const diversityFactor = isKnown ? 1.2 - exploreLevel * 0.55 : 0.8 + exploreLevel * 0.5;
        return { ...f, score: f.score * fastBoost * diversityFactor };
      })
      .sort((a, b) => b.score - a.score);
    const lambda = Math.max(0.42, Math.min(0.95, 0.92 - exploreLevel * 0.48));
    return mmrSelect(clean, 30, lambda).map((item) => item.track);
  }, [
    library, listening, mood, mix, candidates, profile, rotation,
    currentGroups, currentNova, current.hidden, discover, focus,
    exploreLevel, preferFast, fastSources, mutedSet, reasonMap,
  ]);

  const visible = useMemo(() => {
    const hidden = new Set(current.hidden?.map((t) => t.id));
    return picks.filter((t) => !hidden.has(t.id) && !isTrackQuarantined(t.id));
  }, [current.hidden, picks]);

  // Idle top-3 warm so tapping Play on Suggestions starts instantaneously
  const warmedRef = useRef("");
  useEffect(() => {
    if (!visible.length || on || incognito || !music.sound.preload || music.sound.quality === "saver" || !navigator.onLine) return;
    const sig = visible.slice(0, 3).map((t) => t.id).join(",");
    if (sig === warmedRef.current) return;
    warmedRef.current = sig;
    const t = setTimeout(() => {
      music.warm(visible[0]!, 100);
    }, 500);
    return () => clearTimeout(t);
  }, [visible, on, incognito, music]);

  // Batch metadata/fast-path hydration for visible items
  const checkedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!visible.length || !navigator.onLine) return;
    const toCheck = visible
      .slice(0, 16)
      .filter((t) => /^[\w-]{11}$/.test(t.id) && !checkedRef.current.has(t.id));
    if (!toCheck.length) return;
    toCheck.forEach((t) => checkedRef.current.add(t.id));
    const abort = new AbortController();
    void api<{ meta?: Record<string, { fastSrc?: string }> }>(
      "meta/fast-batch",
      { ids: toCheck.map((t) => t.id) },
      AbortSignal.any([abort.signal, AbortSignal.timeout(3500)]),
    )
      .then((res) => {
        if (abort.signal.aborted || !res?.meta) return;
        const hits = Object.entries(res.meta).filter(([, m]) => !!m.fastSrc);
        if (!hits.length) return;
        setFastSources((old) => {
          const next = new Map(old);
          for (const [id, m] of hits) if (m.fastSrc) next.set(id, m.fastSrc);
          return next;
        });
      })
      .catch(() => {});
    return () => abort.abort();
  }, [visible]);

  useEffect(() => {
    if (!mood && !on && visible.length) onDaily(visible);
  }, [visible, mood, on, onDaily]);

  function sendFeedback(track: Track, type: "more" | "less" | "mute") {
    const artist = (track.artist.split(",")[0] || track.artist).trim();
    if (type === "mute") {
      const next = [...new Set([...mutedArtists, artist])];
      setMutedArtists(next);
      saveMutedArtists(owner, next);
      notify(`Muted ${artist}`);
    } else {
      notify(type === "more" ? `More like ${track.title.slice(0, 22)}` : `Showing less like ${artist}`);
    }
    void api("brain/feedback", {
      artist,
      device: client === "android" ? "android" : client === "desktop" ? "desktop" : "web",
      ...(type === "more" ? { liked: true } : type === "mute" ? { hidden: true } : { feedback: "skipped", seconds: 4 }),
    }).catch(() => {});
  }

  const coldStart =
    !pickerDismissed &&
    (current.listens?.length ?? 0) < 5 &&
    current.likes.length === 0 &&
    (current.artists?.length ?? 0) === 0;

  const list = on ? music.state.queue : visible;
  const covers = [...new Map([...list.slice(0, 8), ...tracks].map((t) => [t.coverUrl, t])).values()].slice(0, 3);
  const fallback =
    active && !pending && !currentNova?.tracks.length && !currentGroups?.some((g) => g.songs.length);
  const heading = on ? "Playing suggestions" : discover ? "Discovery Station"
    : isDaypart ? daypartShortLabel() + " Mix" : isDeepCuts ? "Deep Cuts"
    : mood === "replay" ? "On repeat" : selected ? selected.artist + " mix"
    : style ? styleName(style) + " mix" : "Made for you";
  const note = on ? music.state.track.title + " · " + music.state.track.artist
    : pending ? "Tuning your 6-channel mix…"
    : fallback ? "Online radio unavailable. Showing picks from this device."
    : mood === "replay" ? "Your most played songs from the past 30 days"
    : isDaypart ? currentNova?.label || `${daypartShortLabel()} soundtrack tuned to your taste`
    : isDeepCuts ? "Lesser-known picks outside your usual rotation"
    : style ? "A selection of " + styleName(style) + " songs"
    : currentNova?.sources.length
      ? `NovaRec v3 · fused from ${currentNova.sources.length} live sources`
      : seeds.length ? (discover ? "Fresh exploration picks · " : "") + "Inspired by " + seeds.map((s) => s.artist).join(" · ")
      : "Like songs or pick artists below to personalize your mix.";

  const highlightReasons = !on && mood !== "replay"
    ? list.slice(0, 5).map((t) => ({ track: t, info: reasonMap.get(t.id), src: fastSources.get(t.id) })).filter((x) => x.info)
    : [];

  return (
    <MixBrowser key={owner} seeds={seeds} songs={list} pending={pending} profile={profile} rotation={rotation}>
      {coldStart && (
        <section className="taste-picker" aria-label="Quick taste picker">
          <header>
            <h3><Sparkles size={17} /> Pick 3 artists to tune your feed</h3>
            <button type="button" aria-label="Dismiss" onClick={() => {
              setPickerDismissed(true);
              try { localStorage.setItem(PICKER_DISMISS_KEY(owner), "1"); } catch { /* ignore */ }
            }}><X size={16} /></button>
          </header>
          <div className="taste-picker-grid">
            {seedCatalog.artists.map((a) => {
              const activePick = pickedArtists.includes(a.name);
              return (
                <button
                  key={a.name}
                  type="button"
                  className="taste-pick-btn"
                  aria-pressed={activePick}
                  onClick={() => setPickedArtists((old) =>
                    old.includes(a.name) ? old.filter((x) => x !== a.name) : [...old, a.name].slice(-6)
                  )}
                >{a.name}</button>
              );
            })}
          </div>
          {pickedArtists.length >= 1 && (
            <button type="button" className="primary" onClick={() => {
              setPickerDismissed(true);
              try { localStorage.setItem(PICKER_DISMISS_KEY(owner), "1"); } catch { /* ignore */ }
              refresh((r) => r + 1);
            }}>Build my feed ({pickedArtists.length} selected)</button>
          )}
        </section>
      )}
      <div className="mix-feature">
      <section className={"mix-stage" + (discover ? " weekly" : mood === "replay" ? " replay" : "")}>
        <div className="mix-sleeves" aria-hidden="true">
          {covers.map((track, i) => <Artwork key={i} track={track} />)}
        </div>
        <div className="mix-copy">
          <div className="eyebrow"><AudioLines />{on ? "Now playing" : "NovaRec v3"}</div>
          <h2 className={heading.length > 18 ? "long" : ""}>{heading}</h2>
          <p role="status">{note}</p>
          <div className="mix-actions">
            <button role="switch" aria-checked={on} aria-label="Play suggestions" disabled={!list.length}
              onClick={() => on ? music.apply({ playing: false, suggestions: false }) : music.play(list[0]!, list, true, false)}>
              {on ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}{on ? "Pause" : "Play mix"}
            </button>
            {!on && mood !== "replay" && (
              <button disabled={pending} title="Refresh" aria-label="Refresh" onClick={() => {
                freeze({ library: current, candidates: latest, day, sync });
                refresh((r) => r + 1);
              }}>
                <RefreshCw className={pending ? "buffering" : ""}/>
              </button>
            )}
            <button type="button" title="Tune vibe" aria-label="Tune vibe" aria-pressed={vibeOpen} onClick={() => setVibeOpen((v) => !v)}>
              <SlidersHorizontal />
            </button>
            <button type="button" title="Taste Inspector" aria-label="Taste Inspector" onClick={() => setInspectorOpen(true)}>
              <Brain />
            </button>
            {!pending && <ShareButton item={{ kind: "mix", title: heading, tracks: list }} />}
          </div>
        </div>
      </section>
      {client !== "android" && <StationList songs={list}/>}
      </div>
      <div className="mix-tools">
        <div className="mix-filters" role="group" aria-label="Choose a mix">
          {[
            ["", "For you"],
            ["discover", "Discovery Station"],
            ["daypart", daypartShortLabel()],
            ["deep_cuts", "Deep Cuts"],
            ...(current.listens?.length ? [["replay", "Replay"]] : []),
            ...artists.filter((a, i) => client !== "android" && (i < 3 || a === selected)).map((a) => ["artist/" + a.name, a.artist + " mix", profile.familiar.get(a.id)?.coverUrl]),
          ].map(([item, label, photo]) => (
            <button aria-pressed={mood === item} key={item} onClick={() => select(item!)}>
              {photo && <img alt="" src={photo} draggable={false} />}<span>{label}</span>
            </button>
          ))}
        </div>
        <StylePicker value={style} onChange={select} />
      </div>
      {vibeOpen && !on && mood !== "replay" && (
        <div className="vibe-drawer" role="region" aria-label="Live vibe controls">
          <label className="vibe-slider" title="Live diversity control — re-ranks instantly with zero network calls">
            <span>Familiar</span>
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(exploreLevel * 100)}
              aria-label="Familiar to Discover balance"
              onChange={(e) => setExploreLevel(Number(e.target.value) / 100)}
            />
            <span>Discover</span>
          </label>
          <button type="button" className="vibe-chip" aria-pressed={preferFast} onClick={() => setPreferFast((v) => !v)}>
            <Sparkles size={13} /> Prefer instant streams
          </button>
        </div>
      )}
      {!!highlightReasons.length && (
        <div className="rec-reasons" aria-label="Top picks with reasons">
          {highlightReasons.map(({ track, info, src }) => (
            <div className="rec-reason-row" key={track.id}>
              <button type="button" className="rec-play" onClick={() => music.play(track, list, true, false)}>
                <CoverImage url={track.coverUrl} />
                <span style={{ minWidth: 0 }}>
                  <b>{track.title}</b>
                  <small>{track.artist}</small>
                </span>
              </button>
              {info?.reason && <span className="rec-pill">{info.reason}</span>}
              {src === "saavn" && <span className="rec-pill fast">320k Instant</span>}
              <div className="rec-actions">
                <button type="button" title="More like this" aria-label="More like this" onClick={() => sendFeedback(track, "more")}><ThumbsUp size={14} /></button>
                <button type="button" title="Less like this" aria-label="Less like this" onClick={() => sendFeedback(track, "less")}><ThumbsDown size={14} /></button>
                <button type="button" title="Mute artist" aria-label={"Mute " + track.artist} onClick={() => sendFeedback(track, "mute")}><VolumeX size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      {pending && !list.length ? <Searching kind="song"/> : list.length ? (
        <>
          <div className="mix-list-title"><h2>{on ? "Your queue" : "In this mix"}</h2>
            <span>{list.length.toLocaleString()} {list.length === 1 ? "song" : "songs"}</span>
          </div>
          <SongList list={list} />
        </>
      ) : <p role="status">No songs here yet. Try a different filter.</p>}
      {inspectorOpen && (
        <TasteInspector
          mutedArtists={mutedArtists}
          onUnmute={(artist) => {
            const next = mutedArtists.filter((a) => a !== artist);
            setMutedArtists(next);
            saveMutedArtists(owner, next);
          }}
          onResetLocal={() => {
            setMutedArtists([]);
            saveMutedArtists(owner, []);
            refresh((r) => r + 1);
          }}
          onClose={() => setInspectorOpen(false)}
        />
      )}
    </MixBrowser>
  );
}

const categories = ["all", "song", "artist", "album", "ep", "playlist", "podcast"] as const;
const categoryName = (kind: string) =>
  kind === "all" ? "All" : kind === "ep" ? "EPs" : kind[0]!.toUpperCase() + kind.slice(1) + "s";

function SearchSignal() {
  return (
    <div role="status" aria-label="Searching" className="search-signal">
      {[4, 8, 14, 20, 10, 27, 17, 12, 24, 15, 7, 11, 4].map((height, i) => (
        <i key={i} aria-hidden="true" style={{ height, animationDelay: -i * 0.09 + "s" }} />
      ))}
    </div>
  );
}

function Searching({ kind }: { kind: string }) {
  return (
    <div className={"search-preview " + kind} aria-hidden="true">
        {[0, 1, 2, 3].map((row) => (
          <div key={row}><i /><span /><span /></div>
        ))}
    </div>
  );
}

function ShelfRow({
  title,
  items,
  kind,
  onSeeAll,
  onPick,
}: {
  title: string;
  items: UnifiedRow[];
  kind: "artist" | "album" | "playlist" | "podcast";
  onSeeAll: () => void;
  onPick: (item: UnifiedRow) => void;
}) {
  if (!items.length) return null;
  return (
    <section>
      <div className="section-title">
        <h2>{title}</h2>
        <button type="button" onClick={onSeeAll}>See all <ChevronRight /></button>
      </div>
      <div className="h-shelf">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className={"h-card" + (kind === "artist" ? " artist" : "")}
            onClick={() => onPick(item)}
          >
            <span className="h-art"><CoverImage url={item.coverUrl} size={512} /></span>
            <b dir="auto">{item.title}</b>
            <small>{kind === "artist" ? "Artist" : [item.kind && item.kind !== "artist" && item.kind !== "playlist" ? releaseLabel[item.kind] : undefined, item.artist, item.year].filter(Boolean).join(" · ")}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

const moodIcons = {
  pop: Sparkles, hiphop: BoomBox, rnb: CassetteTape, bollywood: Clapperboard,
  indie: Guitar, electronic: Orbit, rock: HandMetal, lofi: Coffee,
  workout: Dumbbell, focus: Headphones, chill: Sunset, classics: Piano,
};

export function Results() {
  const {
    music,
    query,
    incognito,
    cache,
    importPlaylist,
    navigate,
    library,
    recent,
    setQuery,
    logSearch,
    clearSearch,
  } = useStudio();
  const { category: kind, setCategory: choose, preloads, revision, client } = useStudio();
  const [results, setResults] = useState<(Track & { kind?: ReleaseKind; year?: string })[]>([]);
  const [allData, setAllData] = useState<UnifiedSearchResponse>();
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  // Reload active Search results fresh on pull-to-refresh or Reload button
  useEffect(() => {
    const onRefresh = () => {
      clearSearchClientCache(query);
      setReloadTick((t) => t + 1);
    };
    window.addEventListener("avren-refresh", onRefresh);
    return () => window.removeEventListener("avren-refresh", onRefresh);
  }, [query]);

  const q = query.trim().toLowerCase();
  const id = videoId(query);
  const source = playlistId(query);
  const isAll = kind === "all" && !id;
  const playable = kind === "song" || !!id;

  // Instant (<1ms) offline fuzzy matching over likes + history + playlists
  const localMatch = useMemo(() => fuzzySearchLibrary(library, query, id), [library, query, id]);
  const songs = localMatch.songs;
  const lists = localMatch.playlists;

  // Live autocomplete suggestions (local fuzzy + HyperSearch /api/search/suggest)
  useEffect(() => {
    if (!q || q.length < 2 || source || id) {
      setSuggestions([]);
      return;
    }
    setSuggestions(localMatch.suggestions);
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void fetchSuggestions(query, abort.signal).then((remote) => {
        if (abort.signal.aborted || !remote.length) return;
        const merged = [...new Set([...remote, ...localMatch.suggestions])].slice(0, 6);
        setSuggestions(merged);
      });
    }, 110);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, q, source, id, localMatch.suggestions]);

  // Unified HyperSearch for "All" tab OR classic single-category search for individual chips
  useEffect(() => {
    setStatus("");
    if (!id && (source || q.length < 2)) {
      setResults([]);
      setAllData(undefined);
      setLoading(false);
      return;
    }
    const abort = new AbortController();
    if (isAll) {
      const cachedAll = peekUnifiedSearch(query);
      if (cachedAll) setAllData(cachedAll);
      setLoading(true);
      const timer = setTimeout(() => {
        fetchUnifiedSearch(query, abort.signal)
          .then((data) => {
            if (abort.signal.aborted) return;
            setAllData(data);
            setLoading(false);
            if (data.songs?.length && !incognito) cache(data.songs);
            const hasAny =
              data.songs.length || data.artists.length || data.albums.length ||
              data.eps.length || data.playlists.length || data.podcasts.length;
            setStatus(hasAny ? "" : "No matches found.");
          })
          .catch((e) => {
            if (abort.signal.aborted) return;
            setLoading(false);
            if (!cachedAll) setStatus(message(e));
          });
      }, 90);
      return () => {
        clearTimeout(timer);
        abort.abort();
      };
    }

    setLoading(true);
    const timer = setTimeout(() => {
      const reqKind: SearchCategory = kind === "all" ? "song" : kind;
      const request = incognito
        ? api<Track[]>("search", { query: query.trim(), id, kind: reqKind }, abort.signal)
        : preloads.search(query, reqKind, id);
      request
        .then((rows) => {
          if (abort.signal.aborted) return;
          setResults(rows);
          setLoading(false);
          if (playable && rows.length && !incognito) cache(rows);
          setStatus(rows.length ? "" : "No matches found.");
        })
        .catch((e) => {
          if (!abort.signal.aborted) {
            setLoading(false);
            setStatus(message(e));
          }
        });
    }, 160);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, q, source, id, kind, isAll, playable, cache, incognito, preloads, revision, reloadTick]);

  // Pre-warm the most likely playable hit before tap
  const first = playable && q.length >= 2 && !source
    ? (results[0] ?? songs[0])
    : isAll && q.length >= 2 && !source
      ? (allData?.songs[0] ?? songs[0])
      : undefined;
  useEffect(() => {
    if (!first) return;
    music.warm(first, 120);
    return () => music.warm();
  }, [first, music]);

  function openItem(item: UnifiedRow, fallbackKind: "artist" | "album" | "ep" | "playlist" | "podcast") {
    logSearch();
    const k = (item.entityKind || item.kind || fallbackKind) as string;
    if (k === "artist") {
      rememberArtistNameHint(item.id, item.title);
      navigate("artist-" + item.id);
    } else if (k === "playlist") {
      importPlaylist(item.id);
    } else if (k === "song") {
      music.play(item, allData?.songs ?? [item], false, false);
    } else {
      navigate(k + "-" + item.id);
    }
  }

  const filters = (
    <div className="compact filters search-filters" role="group" aria-label="Search categories">
      {categories.map((type) => (
        <button key={type} aria-pressed={kind === type} onClick={() => choose(type)}>
          {categoryName(type)}
        </button>
      ))}
    </div>
  );

  if (!q)
    return (
      <div className="search-start">
        <div className="search-heading"><h1>Search</h1></div>
        {filters}
        {!!recent.length && !incognito && (
          <>
            <div className="section-title"><h2>Recent searches</h2><button onClick={clearSearch}>Clear searches</button></div>
            <div className="search-history">
              {recent.map((term) => (
                <button key={term} onClick={() => setQuery(term)}>
                  <History /><span>{term}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <div className="section-title"><h2>Browse moods & genres</h2></div>
        <div className="mood-grid">
          {MOOD_TILES.map((m) => {
            const Icon = moodIcons[m.id];
            return <button
              key={m.id}
              type="button"
              className="mood-tile"
              style={{ background: m.hue }}
              onClick={() => { setQuery(m.query); choose("all"); }}
            >
              {m.label}
              {client === "android" && <Icon aria-hidden="true"/>}
            </button>;
          })}
        </div>
        <div className="section-title"><h2>Explore {kind === "all" ? "music" : kind === "ep" ? "EPs" : kind + "s"}</h2></div>
        <Explore category={kind === "all" ? "song" : kind} />
        {library.history.length ? <>
          <div className="section-title"><h2>Recently played</h2><button onClick={() => navigate("history")}>View all <ChevronRight /></button></div>
          <Shelf items={library.history} />
        </> : <>
          <div className="section-title"><h2>Quick access</h2></div>
          <QuickLinks />
        </>}
      </div>
    );

  const available = (playable || isAll) && status
    ? tracks.filter((t) => !songs.some((s) => s.id === t.id) && (t.title + " " + t.artist).toLowerCase().includes(q))
    : [];

  const top = allData?.topResult;
  const topKind = top?.entityKind || top?.kind || "song";
  const albumsAndEps = [...(allData?.albums ?? []), ...(allData?.eps ?? [])];

  return (
    <>
      {source && (
        <button className="primary" onClick={() => importPlaylist(source)}>
          <SquarePlay />
          Import playlist from{" "}
          {source.startsWith("spotify:") ? "Spotify" : "YouTube Music"}
        </button>
      )}
      {(!source || id) && (
        <>
          <div className="search-heading">
            <h1>Search results</h1>
            {loading && <SearchSignal />}
            {allData?.degraded && !loading && (
              <span className="search-degraded" title="Primary catalog unavailable — serving instant fallback results">
                Fast fallback active
              </span>
            )}
          </div>
          {!id && filters}
          {!!suggestions.length && !id && (
            <div className="suggest-bar" aria-label="Search suggestions">
              {suggestions.map((s) => (
                <button key={s} type="button" className="suggest-chip" onClick={() => { setQuery(s); logSearch(); }}>
                  {s}
                </button>
              ))}
            </div>
          )}

          {isAll ? (
            loading && !allData ? (
              <Searching kind="song" />
            ) : allData && (top || allData.songs.length || allData.artists.length || albumsAndEps.length || allData.playlists.length || allData.podcasts.length) ? (
              <div className={loading ? "search-stale" : ""} onClickCapture={logSearch}>
                <div className="all-grid">
                  {top && (
                    <div
                      role="button"
                      tabIndex={0}
                      className="top-result-card"
                      onClick={() => openItem(top, "artist")}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openItem(top, "artist"); } }}
                    >
                      <span className={"top-result-art" + (topKind === "artist" ? " artist" : "")}>
                        <CoverImage url={top.coverUrl} size={512} />
                      </span>
                      <div style={{ minWidth: 0 }}>
                        <h3 dir="auto">{top.title}</h3>
                        <div className="top-result-meta">
                          <span className="top-result-pill">{topKind}</span>
                          {topKind !== "artist" && <span>{top.artist}</span>}
                        </div>
                      </div>
                      <span className="top-result-play">
                        {topKind === "song" ? <><Play size={15} fill="currentColor" /> Play</> : <><ChevronRight size={15} /> Open</>}
                      </span>
                    </div>
                  )}
                  {!!allData.songs.length && (
                    <div className="top-songs-col">
                      <div className="section-title" style={{ marginTop: 0 }}>
                        <h2>Songs</h2>
                        <button type="button" onClick={() => choose("song")}>See all <ChevronRight /></button>
                      </div>
                      <SongList list={allData.songs.slice(0, 4)} />
                    </div>
                  )}
                </div>

                <ShelfRow
                  title="Artists"
                  items={allData.artists}
                  kind="artist"
                  onSeeAll={() => choose("artist")}
                  onPick={(item) => openItem(item, "artist")}
                />
                <ShelfRow
                  title="Albums & EPs"
                  items={albumsAndEps}
                  kind="album"
                  onSeeAll={() => choose("album")}
                  onPick={(item) => openItem(item, "album")}
                />
                <ShelfRow
                  title="Playlists"
                  items={allData.playlists}
                  kind="playlist"
                  onSeeAll={() => choose("playlist")}
                  onPick={(item) => openItem(item, "playlist")}
                />
                <ShelfRow
                  title="Podcasts"
                  items={allData.podcasts}
                  kind="podcast"
                  onSeeAll={() => choose("podcast")}
                  onPick={(item) => openItem(item, "podcast")}
                />
              </div>
            ) : status ? (
              available.length ? <SongList list={available} /> : <p role="status">{status}</p>
            ) : null
          ) : loading && !results.length ? (
            <Searching kind={kind} />
          ) : status && !results.length ? (
            available.length ? <SongList list={available} /> : <p role="status">{status}</p>
          ) : playable ? (
            <div className={"search-results" + (loading ? " search-stale" : "")} onClickCapture={logSearch}>
              <SongList list={results} />
            </div>
          ) : (
            <div className={"song-list search-results" + (loading ? " search-stale" : "")}>
              {results.map((item) => (
                <div className="track-row" key={item.id}>
                  <button
                    className="track-info"
                    onClick={() => {
                      logSearch();
                      if (kind === "artist") {
                        rememberArtistNameHint(item.id, item.title);
                        navigate("artist-" + item.id);
                      } else if (kind === "playlist") importPlaylist(item.id);
                      else navigate((item.kind ?? kind) + "-" + item.id);
                    }}
                  >
                    <span className={"thumbnail" + (kind === "artist" ? " artist" : "")}>
                      <CoverImage url={item.coverUrl} />
                    </span>
                    <span className="labels">
                      <b>{item.title}</b>
                      <small>
                        {kind === "artist" ? "View songs" : [item.kind && releaseLabel[item.kind], item.artist, item.year].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                  {kind === "artist" && (
                    <FollowButton
                      compact
                      profile={{
                        name: item.title,
                        id: /^UC[\w-]{22}$/.test(item.id) ? item.id : undefined,
                        coverUrl: item.coverUrl,
                      }}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {(lists.length > 0 || songs.length > 0) && (
        <div className="section-title">
          <h2>In your library</h2>
        </div>
      )}
      {lists.map((p) => (
        <button key={p.id} className="secondary" onClick={() => navigate(p.id)}>
          <ListMusic />
          {p.name}
        </button>
      ))}
      {!!songs.length && <SongList list={songs} />}
    </>
  );
}
