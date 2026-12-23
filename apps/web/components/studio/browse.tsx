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
} from "lucide-react";
import {
  isAlbum, isPlaylist, releaseLabel, type ReleaseKind,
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

function Feed({ onDaily }: { onDaily: (list: Track[]) => void }) {
  const { music, library: current, candidates: latest, owner, revision: sync, client } = useStudio();
  const [mood, choose] = useState("");
  const [revision, refresh] = useState(0);
  const [exploreLevel, setExploreLevel] = useState(0.3);
  const [fastSources, setFastSources] = useState<Map<string, string>>(() => new Map());
  const [response, fill] = useState<{ key: string; groups: Related[]; done?: boolean }>();
  const now = Date.now();
  const day = rotationFor(now, false);
  // History changes on every play. Freeze the ranking inputs until a real
  // refresh, a new day or the first personalized signal on an empty account.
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
  const mix = !mood || discover || mood.startsWith("artist/");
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
  // Depend on the actual requests, not on playhead or library object changes.
  const key = JSON.stringify([
    owner, style, source.sync, revision,
    seeds.map(({ id, artist }) => id || artist),
    discover,
    rotation,
  ]);
  const active = !on && ((mix && seeds.length > 0) || !!style);
  const cachedGroups = useMemo(() => (active && revision === 0 ? readFeedCache(key) : undefined), [active, key, revision]);
  const currentGroups = response?.key === key ? response.groups : cachedGroups;
  const pending = active && !currentGroups;
  const needsFetch = active && !cachedGroups && !(response?.key === key && response.done);
  useEffect(() => {
    if (!needsFetch) return;
    const abort = new AbortController();
    let disposed = false;
    // A slow seed should not hold up the entire mix. Keep any groups that arrived.
    const timeout = setTimeout(() => abort.abort(), 8000);
    async function fromSeed({ id, artist }: { id: string; artist: string }) {
      const { signal } = abort;
      let songs: Track[] = [];
      if (id)
        songs = await api<Track[]>("related", { id }, signal).catch(() => []);
      if (!songs.length && !signal.aborted && artist.length > 1)
        songs = await api<Track[]>(
          "search",
          { query: artist, kind: "song" },
          signal,
        ).catch(() => []);
      return { seed: id || artist, songs };
    }
    const requests = style
      ? [fromSeed({ id: "", artist: (style === "rnb" ? "R&B" : style) + " songs" })]
      : seeds.map(fromSeed);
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
    void Promise.all(tracked).then(async (groups) => {
      const extra: Related[] = [];
      if (discover && !abort.signal.aborted) {
        const further = explore(library, profile, groups, rotation);
        const results = await Promise.all(
          further.map((song) => fromSeed({ id: song.id, artist: "" })),
        );
        extra.push(...results.map((g) => ({ ...g, indirect: true })));
      }
      clearTimeout(timeout);
      if (!disposed) {
        const merged = groups.concat(extra);
        if (merged.some((g) => g.songs.length)) writeFeedCache(key, merged);
        fill({ key, groups: merged, done: true });
      }
    });
    return () => {
      disposed = true;
      clearTimeout(timeout);
      abort.abort();
    };
  }, [needsFetch, seeds, key, discover, library, profile, rotation, style]);
  const listening = mood === "replay" ? current : library;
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
    if (mood === "replay" || base.length <= 2) return base;
    const groups = (currentGroups ?? []).filter((g) => g.songs.length);
    if (groups.length >= 2) {
      const fused = reciprocalRankFusion([
        { tracks: base, weight: 1.5, label: "Profile" },
        ...groups.map((g, i) => ({ tracks: g.songs, weight: 0.9, label: "Seed " + (i + 1) })),
      ]);
      const hidden = new Set(current.hidden?.map((t) => t.id));
      // Architecture 4: give a clean preference boost to songs already verified
      // on fast tiers (JioSaavn 320k / Audius 320k / Archive / fast-path cache).
      const clean = fused
        .filter((f) => !hidden.has(f.track.id))
        .map((f) => {
          const src = fastSources.get(f.track.id);
          const boost = src === "saavn" ? 1.18 : src === "audius" ? 1.12 : src && src !== "youtube" ? 1.08 : 1;
          return { ...f, score: f.score * boost };
        })
        .sort((a, b) => b.score - a.score);
      const lambda = Math.max(0.45, Math.min(0.95, 0.92 - exploreLevel * 0.45));
      return mmrSelect(clean, 30, lambda).map((item) => item.track);
    }
    const lambda = Math.max(0.45, Math.min(0.95, 0.92 - exploreLevel * 0.45));
    return mmrSelect(
      base.map((track, i) => {
        const src = fastSources.get(track.id);
        const boost = src === "saavn" ? 1.25 : src === "audius" ? 1.15 : src && src !== "youtube" ? 1.1 : 1;
        return { track, score: Math.max(0.1, base.length - i) * boost };
      }),
      30,
      lambda,
    ).map((item) => item.track);
  }, [
    library,
    listening,
    mood,
    mix,
    candidates,
    profile,
    rotation,
    currentGroups,
    current.hidden,
    discover,
    focus,
    exploreLevel,
    fastSources,
  ]);
  const visible = useMemo(() => {
    const hidden = new Set(current.hidden?.map(t => t.id));
    return picks.filter(t => !hidden.has(t.id));
  }, [current.hidden, picks]);
  // Non-blocking Architecture 4 fast-check: discovers which Suggestion songs
  // are instant L3 JioSaavn / L4 Audius hits and silently warms the top 2.
  const checkedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!visible.length || !navigator.onLine) return;
    const toCheck = visible
      .slice(0, 12)
      .filter((t) => /^[\w-]{11}$/.test(t.id) && !checkedRef.current.has(t.id));
    if (!toCheck.length) return;
    toCheck.forEach((t) => checkedRef.current.add(t.id));
    const abort = new AbortController();
    void api<{ fastIds?: string[]; sources?: Record<string, string> }>(
      "meta/fast-check",
      toCheck.map((t) => ({ id: t.id, title: t.title, artist: t.artist, duration: t.duration })),
      AbortSignal.any([abort.signal, AbortSignal.timeout(4000)]),
    )
      .then((res) => {
        if (abort.signal.aborted || !res?.sources) return;
        const entries = Object.entries(res.sources);
        if (!entries.length) return;
        setFastSources((old) => {
          const next = new Map(old);
          for (const [id, src] of entries) next.set(id, src);
          return next;
        });
      })
      .catch(() => {});
    return () => abort.abort();
  }, [visible]);
  useEffect(() => {
    if (!mood && !on && visible.length) onDaily(visible);
  }, [visible, mood, on, onDaily]);
  const list = on ? music.state.queue : visible;
  const covers = [...new Map([...list.slice(0, 8), ...tracks].map(t => [t.coverUrl, t])).values()].slice(0, 3);
  const fallback =
    active && !pending && !currentGroups?.some((g) => g.songs.length);
  const heading = on ? "Playing suggestions" : discover ? "Discover weekly"
    : mood === "replay" ? "On repeat" : selected ? selected.artist + " mix"
    : style ? styleName(style) + " mix" : "Daily mix";
  const note = on ? music.state.track.title + " · " + music.state.track.artist
    : pending ? "Finding songs for you…"
    : fallback ? "Related songs are unavailable. Showing picks from this device."
    : mood === "replay" ? "Your most played songs from the past 30 days"
    : style ? "A selection of " + styleName(style) + " songs"
    : seeds.length ? (discover ? "New picks every Monday · " : "") + "Inspired by " + seeds.map(s => s.artist).join(" · ")
    : "Like songs or follow artists to personalize your mix.";
  return (
    <MixBrowser key={owner} seeds={seeds} songs={list} pending={pending} profile={profile} rotation={rotation}>
      <div className="mix-feature">
      <section className={"mix-stage" + (discover ? " weekly" : mood === "replay" ? " replay" : "")}>
        <div className="mix-sleeves" aria-hidden="true">
          {covers.map((track, i) => <Artwork key={i} track={track} />)}
        </div>
        <div className="mix-copy">
          <div className="eyebrow"><AudioLines />{on ? "Now playing" : "Made for you"}</div>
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
                refresh(r => r + 1);
              }}>
                <RefreshCw className={pending ? "buffering" : ""}/>
              </button>
            )}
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
            ["discover", "Discover"],
            ...(current.listens?.length ? [["replay", "Replay"]] : []),
            ...artists.filter((a, i) => client !== "android" && (i < 4 || a === selected)).map(a => ["artist/" + a.name, a.artist + " mix", profile.familiar.get(a.id)?.coverUrl]),
          ].map(([item, label, photo]) => (
            <button aria-pressed={mood === item} key={item} onClick={() => select(item!)}>
              {photo && <img alt="" src={photo} draggable={false} />}<span>{label}</span>
            </button>
          ))}
        </div>
        <StylePicker value={style} onChange={select} />
      </div>
      {!on && mood !== "replay" && list.length > 2 && (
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
      )}
      {pending && !list.length ? <Searching kind="song"/> : list.length ? (
        <>
          <div className="mix-list-title"><h2>{on ? "Your queue" : "In this mix"}</h2>
            <span>{list.length.toLocaleString()} {list.length === 1 ? "song" : "songs"}</span>
          </div>
          <SongList list={list} />
        </>
      ) : <p role="status">No songs here yet. Try a different filter.</p>}
    </MixBrowser>
  );
}

const categories = ["song", "artist", "album", "ep", "playlist", "podcast"] as const;
const categoryName = (kind: string) => kind === "ep" ? "EPs" : kind[0]!.toUpperCase()+kind.slice(1)+"s";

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

export function Results() {
  const {
    music: { warm },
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
  const {category:kind,setCategory:choose,preloads,revision}=useStudio();
  const [results, setResults] = useState<(Track & {kind?:ReleaseKind; year?:string})[]>([]);
  const [status, setStatus] = useState("");
  const q = query.trim().toLowerCase();
  const id = videoId(query);
  const source = playlistId(query);
  const playable = kind === "song" || !!id;
  const songs = useMemo(()=> !q || !playable ? [] : [
    ...new Map(
      [
        ...library.likes,
        ...library.history,
        ...library.playlists.flatMap((p) => p.tracks),
      ].map((t) => [t.id, t]),
    ).values(),
  ].filter(
    (t) =>
      [t.title, t.artist].join(" ").toLowerCase().includes(q) || t.id === id,
  ),[q,id,library,playable]);
  const lists = library.playlists.filter((p) =>
    p.name.toLowerCase().includes(q),
  );
  useEffect(() => {
    setResults([]);
    setStatus("");
    if (!id && (source || q.length < 2)) return;
    setStatus("pending");
    const abort = new AbortController();
    const timer = setTimeout(() => {
      const request = incognito
        ? api<Track[]>("search", { query: query.trim(), id, kind }, abort.signal)
        : preloads.search(query, kind, id);
      request
        .then((rows) => {
          if (abort.signal.aborted) return;
          setResults(rows);
          if (playable && rows.length && !incognito) cache(rows);
          setStatus(rows.length ? "" : "No matches found.");
        })
        .catch((e) => {
          if (!abort.signal.aborted) setStatus(message(e));
        });
    }, 170);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, q, source, id, kind, playable, cache, incognito, preloads, revision]);
  // Resolve the likely search hit before a tap. Audio bytes wait for play.
  const first =
    playable && q.length >= 2 && !source ? (results[0] ?? songs[0]) : undefined;
  useEffect(() => {
    if (!first) return;
    warm(first, 120);
    return () => warm();
  }, [first, warm]);
  const filters = (
    <div className="compact filters search-filters" role="group" aria-label="Search categories">
      {categories.map(type => <button key={type} aria-pressed={kind===type} onClick={()=>choose(type)}>{categoryName(type)}</button>)}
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
                  <History/><span>{term}</span>
                </button>
              ))}
            </div>
          </>
        )}
        <div className="section-title"><h2>Explore {kind==="ep"?"EPs":kind+"s"}</h2></div>
        <Explore category={kind}/>
        {library.history.length ? <>
          <div className="section-title"><h2>Recently played</h2><button onClick={()=>navigate("history")}>View all <ChevronRight/></button></div>
          <Shelf items={library.history}/>
        </> : <>
          <div className="section-title"><h2>Quick access</h2></div>
          <QuickLinks/>
        </>}
      </div>
    );
  const available = playable && status && status !== "pending" ? tracks.filter(t=>
    !songs.some(s=>s.id===t.id) && (t.title+" "+t.artist).toLowerCase().includes(q)
  ) : [];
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
            {status==="pending" && <SearchSignal/>}
          </div>
          {!id && filters}
          {status === "pending" ? (
            <Searching kind={kind} />
          ) : status ? (
            available.length ? <SongList list={available}/> : <p role="status">{status}</p>
          ) : playable ? (
            <div className="search-results" onClickCapture={logSearch}>
              <SongList list={results} />
            </div>
          ) : (
            <div className="song-list search-results">
              {results.map((item) => (
                <div className="track-row" key={item.id}>
                  <button
                    className="track-info"
                    onClick={() => {
                      logSearch();
                      if (kind === "artist") {
                        navigate("artist-" + item.id);
                      } else if (kind === "playlist") importPlaylist(item.id);
                      else navigate((item.kind ?? kind) + "-" + item.id);
                    }}
                  >
                    <span className={"thumbnail"+(kind==="artist"?" artist":"")}>
                      <CoverImage url={item.coverUrl} />
                    </span>
                    <span className="labels">
                      <b>{item.title}</b>
                      <small>
                        {kind === "artist" ? "View songs" : [item.kind && releaseLabel[item.kind],item.artist,item.year].filter(Boolean).join(" · ")}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                  {kind==="artist" && <FollowButton compact profile={{name:item.title,id:item.id,coverUrl:item.coverUrl}}/>}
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
