import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight, AudioLines, ChevronDown, ChevronRight,
  CloudDownload, Ellipsis, Heart, History, Import,
  ListMusic, MessageCircle, MicVocal, MonitorSpeaker, Pause, Play, RefreshCw,
  Search, SkipBack, SkipForward, Users, X,
} from "lucide-react";
import { useStudio } from "@/lib/studio";
import { isPlaylist, releaseLabel, tracks, type Track } from "@/lib/catalog";
import { buildRecentGroups } from "@/lib/history-groups";
import { isLocal } from "@/lib/local-audio";
import { usePosition } from "@/lib/use-player";
import { Artwork, CoverImage, PlaylistArt, RecordDisc } from "./artwork";
import { ArtistLinks, Artists, PlayCount } from "./artists";
import { Like, Row, Results } from "./browse";
import { Timeline, Transport, Recovery } from "./player";
import { minimizePlayer, tabs, useSwipe } from "./gestures";

const labels = ["Home", "Stats", "Discover", "Library"] as const;
const symbols = [
  <path key="home" d="M3 10.7Q3 9 4.5 7.9l5.6-4.3q1.9-1.5 3.8 0l5.6 4.3Q21 9 21 10.7V18q0 3-3 3h-3v-5a3 3 0 00-6 0v5H6q-3 0-3-3Z"/>,
  <g key="stats" strokeWidth="3.4"><path d="M4.5 14v6"/><path d="M12 4v16"/><path d="M19.5 9v11"/></g>,
  <g key="discover"><circle fill="none" cx="12" cy="12" r="9.7"/><path fill="currentColor" d="m16 8-2.3 5.7L8 16l2.3-5.7Z"/></g>,
  <g key="library"><rect x="3" y="3" width="4" height="18" rx="1.5"/><path d="M11 4v16"/><rect x="15" y="4" width="4" height="16" rx="1.5" transform="rotate(-14 17 4)"/></g>,
] as const;

function Signal() {
  return <span className="phone-signal" aria-hidden="true"><i/><i/><i/><i/><i/></span>;
}

export function AndroidTabs() {
  const { navigate, page, music, downloads, challengeInvite, phoneSearch, closePhoneSearch } = useStudio();
  const active = tabs.findIndex(tab => tab === page);
  const selected = active >= 0 || page === "chat" ? active : tabs.indexOf("library");
  return (
    <nav className="phone-tabs" aria-label="Navigation" inert={music.expanded}>
      <div className="phone-cursor" aria-hidden="true" style={{
        transform: "translateX(" + Math.max(0, selected) * 100 + "%)", opacity: selected < 0 ? 0 : 1,
      }}/>
      {tabs.map((tab, i) => {
        return <button key={tab} aria-current={selected === i ? "page" : undefined} onClick={() => {
          if (phoneSearch && page === tab) return closePhoneSearch();
          navigate(tab);
        }}>
          <span><svg viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{symbols[i]}</svg>
            {((tab === "library" && downloads.progress) || (tab === "stats" && challengeInvite)) && <i/>}</span>
          {labels[i]}
        </button>;
      })}
    </nav>
  );
}

export function AndroidBar() {
  const { phoneSearch, closePhoneSearch, navigate, open, user, query, setQuery, logSearch, searchBox, unread, music } = useStudio();
  const results = useRef<HTMLElement>(null);
  useEffect(() => {
    if (phoneSearch) searchBox.current?.focus({preventScroll:true});
  }, [phoneSearch, searchBox]);
  useEffect(() => { results.current?.scrollTo(0, 0); }, [query]);
  if (phoneSearch) return (
    <section className="phone-lookup" aria-label="Music search">
    <form className="phone-search" role="search" onSubmit={e => {
      e.preventDefault(); logSearch(); searchBox.current?.blur();
    }}>
      <Search/>
      <input aria-label="Search music" ref={searchBox} value={query} enterKeyHint="search"
        placeholder="Search or paste a link" onChange={e => setQuery(e.target.value)}
        onKeyDown={e => { if (e.key === "Escape") closePhoneSearch(); }}/>
      {query && <button type="button" aria-label="Clear search" onClick={() => {
        setQuery(""); searchBox.current?.focus();
      }}><X size={18}/></button>}
      <button type="button" className="phone-cancel" aria-label="Close search" onClick={closePhoneSearch}>Cancel</button>
    </form>
    <section ref={results} className="phone-results" data-list-scroll>
      <div className="page" data-view="search"><Results/></div>
    </section>
    </section>
  );
  return <header className="phone-bar">
    <button className="phone-wordmark" onClick={() => navigate("home")}><Signal/>Avren</button>
    <button aria-label="Search" onClick={() => navigate("search")}><Search/></button>
    <button aria-label="Chat" onClick={() => navigate("chat")}><MessageCircle/>
      {(unread || !!music.jam.invitations.length) && <i/>}</button>
    <button aria-label="Settings" onClick={() => open("settings")}>
      <span className="phone-avatar">{user?.name[0]?.toUpperCase() || "A"}</span>
    </button>
  </header>;
}

export function RefreshIndicator() {
  const { refreshing } = useStudio();
  return <span aria-hidden={!refreshing} role="status" aria-label="Refreshing library"
    className={"phone-refresh" + (refreshing ? " busy" : "")}>
    <RefreshCw className={refreshing ? "buffering" : ""}/>
  </span>;
}

function MixRecord({ playing }: { playing: boolean }) {
  return <span className="phone-disc" data-playing={playing} aria-hidden="true">
    <svg className="press-label" viewBox="0 0 120 120">
      <defs>
        <linearGradient id="sunset" x1="0" x2="0" y1="0" y2="1">
          <stop stopColor="#ffe5a2"/><stop offset=".64" stopColor="#ff805d"/><stop offset="1" stopColor="#fc5084"/>
        </linearGradient>
        <path id="press-type" d="M60 60m-44 0a44 44 0 1 1 88 0a44 44 0 1 1-88 0"/>
      </defs>
      <circle cx="60" cy="60" r="60" fill="url(#sunset)"/>
      <circle cx="60" cy="60" r="56" stroke="currentColor" fill="none"/>
      <text fill="currentColor" fontSize="10" fontWeight="850" letterSpacing="2.4">
        <textPath href="#press-type" textLength="276">✦ AVREN ✦ DAILY MIX ✦ AVREN ✦ DAILY MIX </textPath>
      </text>
      <circle cx="60" cy="60" r="40" fill="#291520"/>
      <circle cx="60" cy="56" r="26" fill="url(#sunset)"/>
      <path fill="#291520" d="M22 60h76v7H22zm0 10h76v5H22zm0 9h76v5H22z"/>
      <path fill="#ffbd83" d="M26 67h68v2H26zm4 7h60v2H30zm5 7h50v2H35zm8 7h34v2H43z"/>
    </svg>
    <i/><i/>
  </span>;
}

function FeatureRail({ songs }: { songs: Track[] }) {
  const { music, library, open, importPlaylist, user } = useStudio();
  const [index, select] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = rail.current;
    if (!el) return;
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.intersectionRatio >= .6) select(Array.from(el.children).indexOf(entry.target));
      }
    }, { root: el, threshold: .6 });
    for (const slide of el.children) observer.observe(slide);
    return () => observer.disconnect();
  }, []);
  const { track, playing } = music.state;
  const last = track.id ? track : library.history[0] ?? songs[0];
  const same = !!last && track.id === last.id;
  const isPlaying = same && playing;
  const slides = [
    {
      label: same && playing ? "Now playing" : library.history[0] || track.id ? "Last played" : "Your music",
      title: last?.title || "Your music",
      image: "",
      track: last,
      Icon: isPlaying ? Pause : Play,
      action: isPlaying ? "Pause" : same ? "Resume" : "Play",
      ariaLabel: last ? (isPlaying ? "Pause " : "Play ") + last.title : "Play music",
      Badge: AudioLines,
      text: last?.artist || "Start listening",
      run: () => last && (same ? music.toggle() : music.play(last, library.history.length ? library.history : songs)),
    },
    {
      label: "Avren Jam", title: "Listen together", image: "concert", track: undefined, Icon: Users, action: "Open Jam",
      ariaLabel: "Listen together", Badge: AudioLines,
      text: "Share a live queue with friends", run: () => open(user ? "jam" : "account"),
    },
    {
      label: "Your library", title: "Bring your music", image: "records", track: undefined, Icon: Import, action: "Import",
      ariaLabel: "Bring your music", Badge: AudioLines,
      text: "Import a playlist or album", run: () => importPlaylist(),
    },
  ];
  return <section className="phone-feature" aria-label="Highlights">
    <div className="phone-highlights" ref={rail}>
      {slides.map(({ label, title, text, Icon, image, track: hero, run, action, ariaLabel, Badge }, i) =>
        <button key={i} className={hero ? "phone-hero-song" : undefined} onClick={run} data-current={index === i} aria-label={ariaLabel}>
          {image ? <img src={"/art/" + image + ".jpg"} alt="" decoding="async" fetchPriority="low"/> :
            hero ? <span className="phone-hero-record" data-playing={isPlaying} aria-hidden="true">
              <RecordDisc track={hero}/>
              <Artwork track={hero} className="record-cover" size={512}/>
            </span> : null}
          <span className="phone-caption"><Badge/>{label}</span>
          <strong>{title}</strong>
          <small>{text}</small>
          <span className="phone-feature-action"><Icon fill={i ? "none" : "currentColor"}/>{action}</span>
        </button>)}
    </div>
    <div className="phone-pages" aria-hidden="true">
      {slides.map((_, i) => <i key={i}/>)}
      <i className="selected" style={{transform:"translateX(" + index * 100 + "%)"}}/>
    </div>
  </section>;
}

function SectionLink({ title, to }: { title: string; to: string }) {
  const { navigate } = useStudio();
  return <h2 className="phone-heading"><button onClick={() => navigate(to)}>{title}<ChevronRight/></button></h2>;
}

export function AndroidHome({ daily }: { daily: Track[] }) {
  const { music, library, design, account, navigate } = useStudio();
  const recent = library.history.length > 0 && design.recent !== "Hidden";
  const recentItems = useMemo(() => buildRecentGroups(library), [library]);
  const songs = daily.length ? daily : tracks;
  const shelf = recent ? library.history : songs;
  const lists = library.playlists.filter(isPlaylist).sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned));
  const quick = [
    ["liked", "Liked songs", Heart], ["downloads", "Downloads", CloudDownload],
    ["history", "History", History], ["artists", "Artists", Users],
  ] as const;
  return <div className="phone-home">
    {account.notice && <p className="notice">{account.notice}</p>}
    {design.spotlight !== "Hidden" && <FeatureRail songs={songs}/>}
    {design.shortcuts !== "Hidden" && <div className="phone-quick">
      {quick.map(([id, label, Icon]) => <button key={id} onClick={() => navigate(id)}>
        <span><Icon fill={id === "liked" ? "currentColor" : "none"}/></span>{label}
      </button>)}
    </div>}
    <SectionLink title={recent ? "Recently played" : "Picked for you"} to={recent ? "history" : "suggestions"}/>
    {recent && design.recent === "Rows" ? recentItems.slice(0, 4).map(item =>
      item.type === "collection" ? (
        <button key={item.origin.id} className="recent-collection-row" onClick={() => navigate(item.origin.id)}>
          <span className="recent-collection-art">
            {item.playlist ? <PlaylistArt entry={item.playlist}/> : <CoverImage url={item.origin.coverUrl || item.tracks[0]?.coverUrl || "/art/records.jpg"}/>}
          </span>
          <span className="labels">
            <b>{item.origin.name}</b>
            <small>{item.origin.kind === "playlist" ? "Playlist" : releaseLabel[item.origin.kind]} · {item.tracks.length} played</small>
          </span>
          <ChevronRight size={16}/>
        </button>
      ) : (
        <Row key={item.track.id} track={item.track} list={shelf}/>
      )
    ) : recent ? (
      <div className="phone-shelf">
        {recentItems.slice(0, 12).map(item => {
          if (item.type === "collection") {
            const label = item.origin.kind === "playlist" ? "Playlist" : releaseLabel[item.origin.kind];
            return <button key={item.origin.id} onClick={() => navigate(item.origin.id)} aria-label={item.origin.name}>
              <span className="phone-cover">
                {item.playlist ? <PlaylistArt entry={item.playlist} size={512}/> : <CoverImage url={item.origin.coverUrl || item.tracks[0]?.coverUrl || "/art/records.jpg"} size={512}/>}
              </span>
              <b>{item.origin.name}</b><small>{label} · {item.tracks.length} played</small>
            </button>;
          }
          const track = item.track;
          const active = music.state.track.id === track.id;
          return <button key={track.id} onClick={() => active ? music.toggle() : music.play(track, shelf)}
            aria-label={(active && music.state.playing ? "Pause " : "Play ") + track.title}>
            <span className="phone-cover">
              <Artwork track={track} size={512}/>
              {active && music.state.playing && <Signal/>}
            </span>
            <b className={active ? "accent" : ""}>{track.title}</b><small>{track.artist}</small>
          </button>;
        })}
      </div>
    ) : (
      <div className="phone-shelf">
        {shelf.slice(0, 12).map(track => {
          const active = music.state.track.id === track.id;
          return <button key={track.id} onClick={() => active ? music.toggle() : music.play(track, shelf)}
            aria-label={(active && music.state.playing ? "Pause " : "Play ") + track.title}>
            <span className="phone-cover">
              <Artwork track={track} size={512}/>
              {active && music.state.playing && <Signal/>}
            </span>
            <b className={active ? "accent" : ""}>{track.title}</b><small>{track.artist}</small>
          </button>;
        })}
      </div>
    )}
    {!!lists.length && <>
      <SectionLink title="Your playlists" to="library"/>
      <div className="phone-shelf">
        {lists.slice(0, 10).map(p => <button key={p.id} onClick={() => navigate(p.id)}>
          <PlaylistArt entry={p}/><b>{p.name}</b><small>{p.tracks.length} songs</small>
        </button>)}
      </div>
    </>}
    <SectionLink title={recent ? "Picked for you" : "More to explore"} to="suggestions"/>
    {(recent ? songs : songs.slice(5)).slice(0, 6).map(track =>
      <Row key={track.id} track={track} list={songs}/>)}
    <Artists preview/>
    <button className="phone-discover" onClick={() => navigate("suggestions")}>Discover more <ArrowUpRight/></button>
  </div>;
}

function MiniProgress() {
  const { music } = useStudio();
  const elapsed = usePosition(music);
  const [scrubbing, setScrubbing] = useState(false);
  const [hold, setHold] = useState<{ ratio: number; target: number; until: number } | null>(null);
  const dragging = useRef(false);
  const bar = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLElement>(null);
  const thumb = useRef<HTMLElement>(null);
  const dragRatio = useRef(0);
  const duration = music.state.track.duration || 0;
  const held = hold && Date.now() < hold.until && Math.abs(elapsed - hold.target) > 1.5;
  const ratio = held
    ? hold.ratio
    : duration > 0
      ? Math.min(1, Math.max(0, elapsed / duration))
      : 0;

  useEffect(() => {
    if (!hold) return;
    if (Math.abs(elapsed - hold.target) <= 1.5) {
      setHold(null);
      return;
    }
    const timer = setTimeout(() => setHold(null), Math.max(0, hold.until - Date.now()));
    return () => clearTimeout(timer);
  }, [hold, elapsed]);

  function ratioAt(clientX: number) {
    const rect = bar.current?.getBoundingClientRect();
    if (!rect || !rect.width) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  }

  function paint(r: number) {
    dragRatio.current = r;
    if (fill.current) fill.current.style.transform = "scaleX(" + r + ")";
    if (thumb.current) thumb.current.style.left = r * 100 + "%";
  }

  return (
    <div
      ref={bar}
      className={"mini-progress" + (scrubbing ? " scrubbing" : "") + (held ? " held" : "")}
      role="slider"
      aria-label="Mini player seek"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={Math.round(held ? hold.target : elapsed)}
      tabIndex={duration ? 0 : -1}
      onPointerDown={(e) => {
        if (!duration) return;
        e.preventDefault();
        e.stopPropagation();
        dragging.current = true;
        setHold(null);
        setScrubbing(true);
        e.currentTarget.setPointerCapture(e.pointerId);
        paint(ratioAt(e.clientX));
      }}
      onPointerMove={(e) => {
        if (!dragging.current) return;
        e.stopPropagation();
        paint(ratioAt(e.clientX));
      }}
      onPointerUp={(e) => {
        if (!dragging.current) return;
        e.stopPropagation();
        dragging.current = false;
        const r = ratioAt(e.clientX);
        const target = r * duration;
        paint(r);
        setHold({ ratio: r, target, until: Date.now() + 900 });
        setScrubbing(false);
        music.apply({ position: target });
      }}
      onPointerCancel={(e) => {
        e.stopPropagation();
        dragging.current = false;
        setScrubbing(false);
      }}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <span className="mini-track">
        <i ref={fill} style={scrubbing ? undefined : { transform: "scaleX(" + ratio + ")" }} />
      </span>
      <b ref={thumb} className="mini-thumb" style={scrubbing ? undefined : { left: ratio * 100 + "%" }} />
    </div>
  );
}

function MiniPlayer() {
  const { music } = useStudio();
  const { playing, track, queue } = music.state;
  const swipe = useSwipe({
    up: () => music.expand(true),
    left: () => music.dismiss(),
    right: () => music.dismiss(),
  });
  return <footer className="phone-mini" {...swipe} inert={music.expanded}>
    <Artwork className="phone-ambient" track={track}/>
    <button className="mini-open" aria-label="Now playing" onClick={() => music.expand(true)}>
      <Artwork track={track}/>
      <span key={track.id}><b>{track.title}</b><small>{music.remote ? "Playing remotely" : track.artist}</small></span>
    </button>
    <button aria-label="Previous" onClick={() => music.step(-1)}><SkipBack fill="currentColor"/></button>
    <button className="mini-toggle" aria-label={playing ? "Pause" : "Play"} aria-busy={playing && music.buffering} onClick={music.toggle}>
      {playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}
    </button>
    <button aria-label="Next" disabled={queue.length < 2} onClick={() => music.step(1)}><SkipForward fill="currentColor"/></button>
    {!music.expanded && <MiniProgress/>}
  </footer>;
}

function FullPlayer() {
  const { music, open, menu, design } = useStudio();
  const { track, queue, station } = music.state;
  const container = useRef<HTMLElement>(null);
  useEffect(() => {
    container.current?.focus({ preventScroll: true });
  }, []);
  const close = () => minimizePlayer(music.expand);
  const swipe = useSwipe({
    down: close, up: () => open("queue"),
    left: queue.length > 1 ? () => music.step(1) : undefined,
    right: () => music.step(-1),
  }, "player");
  return <section className="phone-full" ref={container} tabIndex={-1} aria-label="Now playing">
    <Artwork className="phone-ambient" track={track}/>
    <div className="phone-swipe" {...swipe}>
      <header>
        <button aria-label="Minimize player" onClick={close}><ChevronDown/></button>
        <Signal/>
        <span>{station ? station.name + " station" : music.remote ? "Playing remotely" :
          music.jam.session ? "Avren Jam" : "Now playing"}</span>
        {isLocal(track) ? <button aria-label="Devices" onClick={() => open("devices")}><MonitorSpeaker/></button>
          : <button aria-label="Song options" onClick={() => menu(track)}><Ellipsis/></button>}
      </header>
      <div className="phone-art">
        <div className="phone-deck" key={track.id}>
          {design.artwork === "Vinyl" && <span className="phone-disc" aria-hidden="true"/>}
          <Artwork className="phone-jacket" track={track} size={1080}/>
        </div>
      </div>
      <div className="phone-song">
        <div key={track.id}>
          <h1>{track.title}</h1>
          <div className="phone-credits">
            <ArtistLinks track={track}/>
            <PlayCount track={track}/>
          </div>
        </div>
        {!isLocal(track) && <Like track={track}/>}
      </div>
    </div>
    <div className="phone-controls">
      <Timeline key={track.id} wave={design.seek === "Line"}/><Transport/>
      <div className="phone-actions">
        <button onClick={() => open("lyrics")}><MicVocal/>Lyrics</button>
        <button onClick={() => open("queue")}><ListMusic/>Queue</button>
        {!music.remote && <button onClick={() => open("sound")}><AudioLines/>Sound</button>}
        <button onClick={() => open("devices")}><MonitorSpeaker/>Devices</button>
      </div>
    </div>
  </section>;
}

export function AndroidPlayer() {
  const { music, panel } = useStudio();
  if (!music.state.track.id) return null;
  return <>
    <MiniPlayer/>
    {music.expanded && <FullPlayer/>}
    {!panel && <Recovery/>}
  </>;
}
