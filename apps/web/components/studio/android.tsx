import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight, AudioLines, ChartNoAxesColumn, ChevronDown, ChevronRight,
  Compass, Download, Ellipsis, Heart, History, House, Import, Library,
  ListMusic, MessageCircle, MicVocal, MonitorSpeaker, Pause, Play, RefreshCw,
  Search, SkipBack, SkipForward, Users, X,
} from "lucide-react";
import { useStudio } from "@/lib/studio";
import { isPlaylist, tracks, type Track } from "@/lib/catalog";
import { isLocal } from "@/lib/local-audio";
import { usePosition } from "@/lib/use-player";
import { Artwork, PlaylistArt } from "./artwork";
import { ArtistLinks, Artists, PlayCount } from "./artists";
import { Like, Row, Results } from "./browse";
import { Timeline, Transport, Recovery } from "./player";
import { tabs, useSwipe } from "./gestures";

const destinations = [
  [House, "Home"], [ChartNoAxesColumn, "Stats"], [Compass, "Discover"], [Library, "Library"],
] as const;

export function AndroidTabs() {
  const { navigate, page, music, content, downloads, challengeInvite, phoneSearch, closePhoneSearch } = useStudio();
  const active = tabs.findIndex(tab => tab === page);
  return (
    <nav className="phone-tabs" aria-label="Navigation" inert={music.expanded}>
      {tabs.map((tab, i) => {
        const [Icon, label] = destinations[i]!;
        const current = active === i || (tab === "library" && active < 0 && page !== "chat");
        return <button key={tab} aria-current={current ? "page" : undefined} onClick={() => {
          if (phoneSearch && page === tab) return closePhoneSearch();
          content.current?.style.setProperty("--enter-x", Math.sign(i - active) * 24 + "px");
          navigate(tab);
        }}>
          <span><Icon/>{((tab === "library" && downloads.progress) || (tab === "stats" && challengeInvite)) && <i/>}</span>
          {label}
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
        placeholder="Songs, artists, albums or a link" onChange={e => setQuery(e.target.value)}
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
    <button className="phone-wordmark" onClick={() => navigate("home")}><img alt="" src="/avren.svg"/>Avren</button>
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

function FeatureRail({ songs }: { songs: Track[] }) {
  const { music, open, importPlaylist, user } = useStudio();
  const [index, select] = useState(0);
  const rail = useRef<HTMLDivElement>(null);
  const playing = music.state.playing && music.state.suggestions;
  const slides = [
    {
      label: "Made for you", title: "Daily mix", image: "horizon", Icon: playing ? Pause : Play,
      text: [...new Set(songs.slice(0, 6).map(t => t.artist))].slice(0, 2).join(", "),
      run: () => playing ? music.toggle() : music.play(songs[0]!, songs, true, false),
    },
    {
      label: "Avren Jam", title: "Listen together", image: "concert", Icon: Users,
      text: "Share a live queue with friends", run: () => open(user ? "jam" : "account"),
    },
    {
      label: "Your library", title: "Bring your music", image: "records", Icon: Import,
      text: "Import a playlist or album", run: () => importPlaylist(),
    },
  ];
  return <section className="phone-feature" aria-label="Highlights">
    <div className="phone-highlights" ref={rail} onScroll={({currentTarget: el}) => {
      select(Math.round(el.scrollLeft / (el.clientWidth + 12)));
    }}>
      {slides.map(({ label, title, text, Icon, image, run }, i) =>
        <button key={label} onClick={run} aria-label={i ? title : (playing ? "Pause" : "Play") + " daily mix"}>
          <img src={"/art/" + image + ".jpg"} alt="" fetchPriority={i ? "low" : "high"}/>
          <span className="phone-caption"><AudioLines/>{label}</span>
          <strong>{title}</strong>
          <small>{text}</small>
          <span className="phone-feature-action"><Icon fill={i ? "none" : "currentColor"}/></span>
        </button>)}
    </div>
    <div className="phone-pages" aria-hidden="true">
      {slides.map(({ label }, i) => <i key={label} className={index === i ? "selected" : ""}/>)}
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
  const songs = daily.length ? daily : tracks;
  const shelf = recent ? library.history : songs;
  const lists = library.playlists.filter(isPlaylist).sort((a,b) => Number(!!b.pinned) - Number(!!a.pinned));
  const quick = [
    ["liked", "Liked songs", Heart], ["downloads", "Downloads", Download],
    ["history", "History", History], ["artists", "Artists", Users],
  ] as const;
  return <div className="phone-home">
    {account.notice && <p className="notice">{account.notice}</p>}
    {design.spotlight !== "Hidden" && <FeatureRail songs={songs}/>}
    <SectionLink title={recent ? "Recently played" : "Picked for you"} to={recent ? "history" : "suggestions"}/>
    {recent && design.recent === "Rows" ? shelf.slice(0, 4).map(track =>
      <Row key={track.id} track={track} list={shelf}/>) : (
      <div className="phone-shelf">
        {shelf.slice(0, 12).map(track => {
          const active = music.state.track.id === track.id;
          return <button key={track.id} onClick={() => active ? music.toggle() : music.play(track, shelf)}
            aria-label={(active && music.state.playing ? "Pause " : "Play ") + track.title}>
            <Artwork track={track} size={512}/>
            <b className={active ? "accent" : ""}>{track.title}</b><small>{track.artist}</small>
          </button>;
        })}
      </div>
    )}
    {design.shortcuts !== "Hidden" && <div className="phone-quick">
      {quick.map(([id, label, Icon]) => <button key={id} onClick={() => navigate(id)}>
        <Icon fill={id === "liked" ? "currentColor" : "none"}/>{label}
      </button>)}
    </div>}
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
  const position = usePosition(music);
  return <span className="mini-progress">
    <i style={{ transform: "scaleX(" + Math.min(position / (music.state.track.duration || 1), 1) + ")" }}/>
  </span>;
}

function MiniPlayer() {
  const { music } = useStudio();
  const { playing, track, queue } = music.state;
  const swipe = useSwipe({
    up: () => music.expand(true),
    left: queue.length > 1 ? () => music.step(1) : undefined,
    right: () => music.step(-1),
  });
  return <footer className="phone-mini" {...swipe} inert={music.expanded}>
    <button className="mini-open" aria-label="Now playing" onClick={() => music.expand(true)}>
      <Artwork track={track}/>
      <span key={track.id}><b>{track.title}</b><small>{music.remote ? "Playing remotely" : track.artist}</small></span>
    </button>
    <button aria-label="Previous" onClick={() => music.step(-1)}><SkipBack fill="currentColor"/></button>
    <button aria-label={playing ? "Pause" : "Play"} aria-busy={playing && music.buffering} onClick={music.toggle}>
      {playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}
    </button>
    <button aria-label="Next" disabled={queue.length < 2} onClick={() => music.step(1)}><SkipForward fill="currentColor"/></button>
    <MiniProgress/>
  </footer>;
}

function FullPlayer() {
  const { music, open, menu, motion } = useStudio();
  const { track, queue, station } = music.state;
  const container = useRef<HTMLElement>(null);
  const closing = useRef(false);
  const { expand } = music;
  useEffect(() => {
    const player = container.current;
    closing.current = false;
    player?.focus({ preventScroll: true });
    return () => { closing.current = true; };
  }, []);
  function close() {
    if (closing.current) return;
    const el = container.current;
    if (!motion || !el) return expand(false);
    closing.current = true;
    const animation = el.animate([{ transform: "translateY(0)" }, { transform: "translateY(100%)" }],
      { duration: 205, easing: "cubic-bezier(.4,0,.7,.45)", fill: "forwards" });
    animation.onfinish = () => expand(false);
  }
  const swipe = useSwipe({
    down: close, up: () => open("queue"),
    left: queue.length > 1 ? () => music.step(1) : undefined,
    right: () => music.step(-1),
  });
  return <section className="phone-full" ref={container} tabIndex={-1} aria-label="Now playing">
    <div className="phone-swipe" {...swipe}>
      <header>
        <button aria-label="Minimize player" onClick={close}><ChevronDown/></button>
        <span>{station ? station.name + " station" : music.remote ? "Playing remotely" :
          music.jam.session ? "Avren Jam" : "Now playing"}</span>
        {isLocal(track) ? <button aria-label="Devices" onClick={() => open("devices")}><MonitorSpeaker/></button>
          : <button aria-label="Song options" onClick={() => menu(track)}><Ellipsis/></button>}
      </header>
      <div className="phone-art">
        <Artwork key={track.id} track={track} size={1080}/>
      </div>
      <div className="phone-song">
        <div key={track.id}>
          <h1>{track.title}</h1>
          <ArtistLinks track={track}/>
          <PlayCount track={track}/>
        </div>
        {!isLocal(track) && <Like track={track}/>}
      </div>
    </div>
    <div className="phone-controls">
      <Timeline key={track.id}/><Transport/>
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
