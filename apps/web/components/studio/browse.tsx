import { useState, useEffect, useMemo } from "react";
import {
  ArrowUpRight,
  AudioLines,
  ChevronRight,
  History,
  Library,
  Ellipsis,
  Heart,
  ListMusic,
  Pause,
  Play,
  Search,
  SquarePlay,
  RefreshCw,
} from "lucide-react";
import {
  spotlights,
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
import { useStudio } from "@/lib/studio";
import { api, message } from "@/lib/api";
import { ShareButton } from "./social";
import { MixBrowser } from "./mix-browser";

export function Like({ track }: { track: Track }) {
  const { like, library } = useStudio();
  const saved = library.likes.some((i) => i.id === track.id);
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
  remove,
}: {
  track: Track;
  list: Track[];
  remove?: () => void;
}) {
  const { music, menu, page } = useStudio();
  const active = music.state.track.id === track.id;
  const playing = active && music.state.playing;
  return (
    <div className={"track-row " + (playing ? "playing" : "")}>
      <button
        className="track-info"
        onPointerEnter={() => music.warm(track)}
        onPointerLeave={() => music.warm()}
        onClick={() =>
          active
            ? music.toggle()
            : music.play(track, list, page === "suggestions")
        }
      >
        <span className="thumbnail">
          <img alt="" src={track.coverUrl} />
          {playing ? (
            <Pause fill="currentColor" />
          ) : (
            <Play fill="currentColor" />
          )}
        </span>
        <span className="labels">
          <b>{track.title}</b>
          <small>{track.artist}</small>
        </span>
      </button>
      <Like track={track} />
      <time>{track.duration ? time(track.duration) : "–:––"}</time>
      {remove ? (
        <button title="Remove song" onClick={remove}>
          Remove
        </button>
      ) : (
        <button
          title={"Options for " + track.title}
          onClick={() => menu(track)}
        >
          <Ellipsis size={18} />
        </button>
      )}
    </div>
  );
}

export function SongList({
  list,
  rows = list,
  remove,
}: {
  list: Track[];
  rows?: Track[];
  remove?: (t: Track) => void;
}) {
  return (
    <div className="song-list">
      {rows.map((track) => (
        <Row
          key={track.id}
          track={track}
          list={list}
          remove={remove ? () => remove(track) : undefined}
        />
      ))}
    </div>
  );
}

function Shelf({ items }: { items: Track[] }) {
  const { music, menu } = useStudio();
  return (
    <div className="covers">
      {items.map((t) => {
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
                <img alt="" src={t.coverUrl} />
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
                <small>{t.artist}</small>
              </span>
            </button>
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
export function Home() {
  const { navigate, account, user, library, music } = useStudio();
  const last = library.history[0];
  const active = last?.id === music.state.track.id && music.state.playing;
  const shortcuts = [
    ["liked", "Liked songs", Heart, "concert", library.likes.length],
    ["library", "Playlists", Library, "records", library.playlists.length],
    ["history", "History", History, "guitar", library.history.length],
  ] as const;
  return (
    <>
      {account.notice && <p className="notice">{account.notice}</p>}
      <section className="hero personal">
        <div className="grooves" aria-hidden="true">
          <div className="vinyl-disc">
            <div className="vinyl-label">
              {last ? (
                <img src={last.coverUrl} alt="" />
              ) : (
                <svg viewBox="0 0 100 100">
                  <defs>
                    <path
                      id="label-ring"
                      d="M 50 50 m -39 0 a 39 39 0 1 1 78 0 a 39 39 0 1 1 -78 0"
                    />
                  </defs>
                  <text>
                    <textPath href="#label-ring" textLength="243">
                      AVREN RECORDS ✦ SIDE A ✦ AVREN RECORDS ✦ SIDE A ✦{" "}
                    </textPath>
                  </text>
                  <text
                    x="50"
                    y="37"
                    textAnchor="middle"
                    className="record-logo"
                  >
                    Avren
                  </text>
                  <path
                    d="M28 61h44M28 64h44M40 67h20"
                    stroke="currentColor"
                    strokeWidth="1"
                  />
                  <text x="50" y="79" textAnchor="middle">
                    33 ⅓ RPM
                  </text>
                </svg>
              )}
            </div>
          </div>
        </div>
        <div className="hero-body">
          <div className="eyebrow">
            <AudioLines size={18} />
            {last
              ? "Last played"
              : user
                ? "Welcome, " + user.name
                : "Welcome to Avren"}
          </div>
          <h1>{last?.title ?? "Your music"}</h1>
          <p>
            {last?.artist ??
              "Your recent plays and favorites will appear here."}
          </p>
          {last ? (
            <button
              className="primary"
              onClick={() =>
                last.id === music.state.track.id
                  ? music.toggle()
                  : music.play(last, library.history)
              }
            >
              {active ? (
                <Pause fill="currentColor" />
              ) : (
                <Play fill="currentColor" />
              )}
              {active
                ? "Pause"
                : last.id === music.state.track.id && music.state.position > 0
                  ? "Resume"
                  : "Play again"}
            </button>
          ) : (
            <button className="primary" onClick={() => navigate("search")}>
              Find music <ArrowUpRight />
            </button>
          )}
        </div>
      </section>
      {library.history.length > 0 && (
        <>
          <div className="section-title">
            <h2>Recently played</h2>
            <button onClick={() => navigate("history")}>
              History <ChevronRight />
            </button>
          </div>
          <Shelf items={library.history.slice(0, 6)} />
        </>
      )}
      <div className="section-title">
        <h2>Quick access</h2>
      </div>
      <div className="shortcuts">
        {shortcuts.map(([id, title, Icon, photo, count]) => (
          <button key={id} onClick={() => navigate(id)}>
            <img alt="" src={"/art/" + photo + ".jpg"} />
            <Icon />
            <span>
              {title}
              <small>
                {count} {id === "library" ? "playlist" : "song"}
                {count === 1 ? "" : "s"}
              </small>
            </span>
            <ChevronRight />
          </button>
        ))}
      </div>
      {library.likes.length > 0 && (
        <>
          <div className="section-title">
            <h2>Liked songs</h2>
            <button onClick={() => navigate("liked")}>
              See all <ChevronRight />
            </button>
          </div>
          <SongList list={library.likes.slice(0, 6)} />
        </>
      )}
    </>
  );
}

export function Suggestions() {
  const { music, library, candidates, owner } = useStudio();
  const [mood, choose] = useState("");
  const [revision, refresh] = useState(0);
  const [response, fill] = useState<{ key: string; groups: Related[] }>();
  const now = Date.now();
  const day = rotationFor(now, false);
  const profile = useMemo(() => taste(library), [library]);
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
  const on = music.state.suggestions && music.state.playing;
  // Depend on the actual requests, not on playhead or library object changes.
  const key = JSON.stringify([
    owner,
    seeds.map(({ id, artist }) => id || artist),
    discover,
    rotation,
  ]);
  const active = !on && mix && seeds.length > 0;
  const pending = active && response?.key !== key;
  useEffect(() => {
    if (!pending) return;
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
    void Promise.all(seeds.map(fromSeed)).then(async (groups) => {
      const extra: Related[] = [];
      if (discover && !abort.signal.aborted) {
        const further = explore(library, profile, groups, rotation);
        const results = await Promise.all(
          further.map((song) => fromSeed({ id: song.id, artist: "" })),
        );
        extra.push(...results.map((g) => ({ ...g, indirect: true })));
      }
      clearTimeout(timeout);
      if (!disposed) fill({ key, groups: groups.concat(extra) });
    });
    return () => {
      disposed = true;
      clearTimeout(timeout);
      abort.abort();
    };
  }, [pending, seeds, key, discover, library, profile, rotation]);
  const picks = useMemo(() => {
    if (mood === "replay")
      return topSongs(
        replay(library.listens ?? [], profile, Date.now()),
        library,
      )
        .map((row) => row.track)
        .slice(0, 30);
    const pool = mix
      ? [...tracks, ...candidates]
      : tracks.filter((t) => moods(t).includes(mood));
    return recommend(library, pool, {
      profile,
      rotation,
      discover,
      personalized: mix,
      focus,
      related: mix && response?.key === key ? response.groups : [],
    });
  }, [
    library,
    mood,
    mix,
    candidates,
    profile,
    rotation,
    response,
    key,
    discover,
    focus,
  ]);
  const list = on ? music.state.queue : picks;
  const inspiration = mix && !on ? seeds[0] : undefined;
  const artist = spotlights.find(
    (a) => a.name === (inspiration?.artist ?? list[0]?.artist),
  );
  const cover =
    (inspiration && profile.familiar.get(inspiration.id)) || list[0];
  const fallback =
    active && !pending && !response?.groups.some((g) => g.songs.length);
  const heading = on
    ? "Playing suggestions"
    : discover
      ? "Discover weekly"
      : mood === "replay"
        ? "On repeat"
        : selected
          ? selected.artist + " mix"
          : mix && seeds.length
            ? "Daily mix"
            : "Song picks";
  return (
    <>
      <section className={"hero mix-hero " + (artist?.photo ?? "mix-art")}>
        <img
          className="hero-img"
          src={
            artist
              ? "/art/" + artist.photo + ".jpg"
              : cover?.coverUrl || "/art/records.jpg"
          }
          alt=""
        />
        <div className="hero-body">
          <div className="eyebrow">
            <AudioLines size={18} />
            {seeds.length ? "Picked for you" : "Start listening"}
          </div>
          <h1>Suggestions</h1>
          <button
            className="suggest-toggle"
            role="switch"
            disabled={!list.length || pending}
            aria-label="Play suggestions"
            aria-checked={on}
            onClick={() =>
              on
                ? music.apply({ playing: false, suggestions: false })
                : music.play(list[0]!, list, true)
            }
          >
            <span /> Play suggestions
          </button>
        </div>
      </section>
      <MixBrowser
        key={owner}
        seeds={seeds}
        songs={list}
        pending={pending}
        profile={profile}
        rotation={rotation}
      >
        <div className="section-title">
          <h2>{heading}</h2>
          {!pending && (
            <ShareButton item={{ kind: "mix", title: heading, tracks: list }} />
          )}
          {!on && mix && (
            <button disabled={pending} onClick={() => refresh((r) => r + 1)}>
              <RefreshCw /> Refresh
            </button>
          )}
        </div>
        {!on && (
          <div className="compact filters mix-filters">
            {[
              ["", "For you"],
              ["discover", "Discover"],
              ...(library.listens?.length ? [["replay", "Replay"]] : []),
              ...artists
                .filter((a, i) => i < 4 || a === selected)
                .map((a) => ["artist/" + a.name, a.artist + " mix"]),
              ...["pop", "rock", "mellow", "rnb", "rap", "upbeat", "dance"].map(
                (m) => [m, m === "rnb" ? "R&B" : m],
              ),
            ].map(([item, label]) => (
              <button
                aria-pressed={mood === item}
                key={item}
                onClick={() => choose(item!)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {!on && mix && (
          <div className="mix-note" role="status">
            {pending
              ? "Finding songs for you…"
              : fallback
                ? "Related songs are unavailable. Showing picks from this device."
                : seeds.length
                  ? (discover ? "New picks every Monday · " : "") +
                    "Inspired by " +
                    seeds.map((s) => s.artist).join(" · ")
                  : "Like songs or follow artists to personalize your mix."}
          </div>
        )}
        {!pending && !list.length && (
          <p>No songs here yet. Try a different filter.</p>
        )}
        {!pending && <SongList list={list} />}
      </MixBrowser>
    </>
  );
}

const categories = ["song", "artist", "album", "playlist"] as const;
type Category = (typeof categories)[number];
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
  const [kind, choose] = useState<Category>("song");
  const [results, setResults] = useState<Track[]>([]);
  const [status, setStatus] = useState("");
  const q = query.trim().toLowerCase();
  const id = videoId(query);
  const source = playlistId(query);
  const playable = kind === "song" || !!id;
  const songs = [
    ...new Map(
      [
        ...tracks,
        ...library.likes,
        ...library.history,
        ...library.playlists.flatMap((p) => p.tracks),
      ].map((t) => [t.id, t]),
    ).values(),
  ].filter(
    (t) =>
      [t.title, t.artist].join(" ").toLowerCase().includes(q) || t.id === id,
  );
  const lists = library.playlists.filter((p) =>
    p.name.toLowerCase().includes(q),
  );
  useEffect(() => {
    setResults([]);
    setStatus("");
    if (!id && (source || q.length < 2)) return;
    setStatus("Searching YouTube Music…");
    const abort = new AbortController();
    const timer = setTimeout(() => {
      api<Track[]>("search", { query: query.trim(), id, kind }, abort.signal)
        .then((rows) => {
          if (abort.signal.aborted) return;
          setResults(rows);
          if (playable && rows.length && !incognito) cache(rows);
          setStatus(rows.length ? "" : "No matches on YouTube Music.");
        })
        .catch((e) => {
          if (!abort.signal.aborted) setStatus(message(e));
        });
    }, 400);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query, q, source, id, kind, playable, cache, incognito]);
  // Resolve the likely search hit before a tap. Audio bytes wait for play.
  const first =
    playable && q.length >= 2 && !source ? (results[0] ?? songs[0]) : undefined;
  useEffect(() => {
    if (!first) return;
    warm(first, 120);
    return () => warm();
  }, [first, warm]);
  if (!q)
    return (
      <div className="empty">
        <Search />
        <h2>Find music</h2>
        <p>Search YouTube Music or paste a Spotify or YouTube playlist link.</p>
        {!!recent.length && (
          <div className="compact recent">
            {recent.map((term) => (
              <button key={term} onClick={() => setQuery(term)}>
                {term}
              </button>
            ))}
            <button onClick={clearSearch}>Clear searches</button>
          </div>
        )}
      </div>
    );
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
          <div className="section-title">
            <h2>
              <SquarePlay />
              YouTube Music
            </h2>
          </div>
          {!id && (
            <div className="compact filters">
              {categories.map((type) => (
                <button
                  key={type}
                  aria-pressed={kind === type}
                  onClick={() => choose(type)}
                >
                  {type}s
                </button>
              ))}
            </div>
          )}
          {status ? (
            <p role="status">{status}</p>
          ) : playable ? (
            <div onClickCapture={logSearch}>
              <SongList list={results} />
            </div>
          ) : (
            <div className="song-list">
              {results.map((item) => (
                <div className="track-row" key={item.id}>
                  <button
                    className="track-info"
                    onClick={() => {
                      logSearch();
                      if (kind === "artist") {
                        navigate("artist-" + item.id);
                      } else if (kind === "album") navigate("album-" + item.id);
                      else importPlaylist(item.id);
                    }}
                  >
                    <span className="thumbnail">
                      <img alt="" src={item.coverUrl} />
                    </span>
                    <span className="labels">
                      <b>{item.title}</b>
                      <small>
                        {kind === "artist" ? "View songs" : item.artist}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {(lists.length > 0 || songs.length > 0) && (
        <div className="section-title">
          <h2>In Avren</h2>
        </div>
      )}
      {lists.map((p) => (
        <button key={p.id} className="secondary" onClick={() => navigate(p.id)}>
          <ListMusic />
          {p.name}
        </button>
      ))}
      <SongList list={songs} />
    </>
  );
}
