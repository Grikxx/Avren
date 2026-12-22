import { useState, useEffect } from "react";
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
  Plus,
  Search,
  SquarePlay,
} from "lucide-react";
import {
  spotlights,
  time,
  tracks,
  videoId,
  playlistId,
  type Track,
} from "@/lib/catalog";
import { moods, recommend } from "@/lib/recommend";
import { useStudio } from "@/lib/studio";
import { ChartNoAxesColumn, Users, Import } from "lucide-react";
import { api, message } from "@/lib/api";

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
  const { music, menu } = useStudio();
  const active = music.state.track.id === track.id;
  const playing = active && music.state.playing;
  return (
    <div className={"track-row " + (playing ? "playing" : "")}>
      <button
        className="track-info"
        onClick={() => (active ? music.toggle() : music.play(track, list))}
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
  remove,
}: {
  list: Track[];
  remove?: (t: Track) => void;
}) {
  return (
    <div className="song-list">
      {list.map((track) => (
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
                active ? music.toggle() : music.play(last, library.history)
              }
            >
              {active ? (
                <Pause fill="currentColor" />
              ) : (
                <Play fill="currentColor" />
              )}
              {active ? "Pause" : "Play again"}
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
  const { music, library, candidates } = useStudio();
  const [related, fill] = useState<Track[]>([]);
  const artistSeed =
    library.artists?.[0] ||
    library.likes[0]?.artist ||
    library.history[0]?.artist;
  useEffect(() => {
    if (!artistSeed || artistSeed.length < 2) return;
    const abort = new AbortController();
    api<Track[]>("search", { query: artistSeed, kind: "song" }, abort.signal)
      .then(fill)
      .catch(() => {});
    return () => abort.abort();
  }, [artistSeed]);
  const [mood, choose] = useState("");
  const pool = [
    ...new Map(
      [...tracks, ...candidates, ...related].map((t) => [t.id, t]),
    ).values(),
  ];
  const on = music.state.suggestions && music.state.playing;
  const list = on
    ? music.state.queue
    : recommend(
        library,
        mood ? pool.filter((t) => moods(t).includes(mood)) : pool,
      );
  const artist =
    spotlights.find((a) => a.name === list[0]?.artist) ?? spotlights[0]!;
  return (
    <>
      <section className={"hero " + artist.photo}>
        <img
          className="hero-img"
          src={"/art/" + artist.photo + ".jpg"}
          alt=""
        />
        <div className="hero-body">
          <div className="eyebrow">
            <AudioLines size={18} />
            {library.history.length || library.likes.length
              ? "Picked for you"
              : "Start listening"}
          </div>
          <h1>Suggestions</h1>
          <button
            className="suggest-toggle"
            role="switch"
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
      <div className="section-title">
        <h2>{on ? "Playing suggestions" : "Song picks"}</h2>
      </div>
      {!on && (
        <div className="compact filters">
          {["", "pop", "rock", "mellow", "rnb", "rap", "upbeat", "dance"].map(
            (item) => (
              <button
                aria-pressed={mood === item}
                key={item}
                onClick={() => choose(item)}
              >
                {item === "rnb" ? "R&B" : item || "All"}
              </button>
            ),
          )}
        </div>
      )}
      <SongList list={list} />
    </>
  );
}

export function Collection() {
  const {
    library,
    update,
    page,
    open,
    navigate,
    select,
    music,
    importPlaylist,
  } = useStudio();
  const saved = library.playlists.find((p) => p.id === page);
  const entry = [
    ...library.playlists,
    { id: "liked", name: "Liked Songs", tracks: library.likes },
    { id: "history", name: "History", tracks: library.history },
  ].find((p) => p.id === page);
  if (!entry)
    return (
      <>
        <div className="library-top">
          <h1>Your library</h1>
          <button className="primary" onClick={() => importPlaylist()}>
            <SquarePlay />
            Import from YouTube
          </button>
        </div>
        <div className="library-shortcuts">
          <button onClick={() => navigate("liked")}>
            <Heart />
            Liked Songs
          </button>
          <button onClick={() => open("artists")}>
            <Users />
            Artists
          </button>
          <button onClick={() => open("stats")}>
            <ChartNoAxesColumn />
            Stats
          </button>
          <button onClick={() => navigate("local")}>
            <AudioLines />
            Local files
          </button>
          <button onClick={() => open("backup")}>
            <Import />
            Backups
          </button>
        </div>
        <div className="section-title">
          <h2>Playlists</h2>
          <button
            onClick={() => {
              select(null);
              open("new");
            }}
          >
            <Plus /> New playlist
          </button>
        </div>
        {!library.playlists.length && (
          <p>Create a playlist to collect songs here.</p>
        )}
        <div className="collections">
          {library.playlists.map((p) => (
            <button key={p.id} onClick={() => navigate(p.id)}>
              {p.tracks[0] ? (
                <img src={p.tracks[0].coverUrl} alt="" />
              ) : (
                <ListMusic />
              )}
              <b>{p.name}</b>
              <small>{p.tracks.length} songs</small>
            </button>
          ))}
        </div>
      </>
    );
  return (
    <>
      <div className="collection-head">
        {entry.tracks[0] && <img src={entry.tracks[0].coverUrl} alt="" />}
        <div>
          <h1>{entry.name}</h1>
          {entry.tracks[0] && (
            <button
              className="primary"
              onClick={() => music.play(entry.tracks[0]!, entry.tracks)}
            >
              <Play fill="currentColor" /> Play all
            </button>
          )}
          {saved?.source && (
            <button
              className="text-btn"
              onClick={() => importPlaylist(saved.source)}
            >
              Refresh from YouTube
            </button>
          )}
          {saved && (
            <button
              className="text-btn"
              onClick={() => {
                const name = prompt("Rename playlist", saved.name)?.trim();
                if (name)
                  update({
                    ...library,
                    playlists: library.playlists.map((p) =>
                      p === saved ? { ...p, name: name.slice(0, 50) } : p,
                    ),
                  });
              }}
            >
              Rename
            </button>
          )}
          {page === "history" && (
            <>
              <button className="text-btn" onClick={() => open("stats")}>
                Stats
              </button>
              <button
                className="text-btn"
                onClick={() => {
                  if (confirm("Clear history and listening stats?"))
                    update({ ...library, history: [], listens: [] });
                }}
              >
                Clear
              </button>
            </>
          )}
          {saved && (
            <button
              className="text-btn"
              onClick={() => {
                if (confirm("Delete this playlist?")) {
                  update({
                    ...library,
                    playlists: library.playlists.filter((p) => p !== saved),
                  });
                  navigate("library");
                }
              }}
            >
              Delete playlist
            </button>
          )}
        </div>
      </div>
      {!entry.tracks.length && (
        <div className="empty">
          <ListMusic />
          <p>
            {saved
              ? "Use the song menu to add tracks."
              : page === "liked"
                ? "Tap the heart on a song to save it here."
                : "Songs you play will appear here."}
          </p>
          <button className="primary" onClick={() => navigate("search")}>
            Find music
          </button>
        </div>
      )}
      <SongList
        list={entry.tracks}
        remove={
          saved
            ? (t) =>
                update({
                  ...library,
                  playlists: library.playlists.map((p) =>
                    p === saved
                      ? { ...p, tracks: p.tracks.filter((i) => i.id !== t.id) }
                      : p,
                  ),
                })
            : undefined
        }
      />
    </>
  );
}

const categories = ["song", "artist", "album", "playlist"] as const;
type Category = (typeof categories)[number];
export function Results() {
  const { query, setQuery, cache, importPlaylist, navigate, library } =
    useStudio();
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
          if (playable && rows.length) cache(rows);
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
  }, [query, q, source, id, kind, playable, cache]);
  if (!q)
    return (
      <div className="empty">
        <Search />
        <h2>Find music</h2>
        <p>Search YouTube Music or paste a song or playlist link.</p>
      </div>
    );
  return (
    <>
      {source && (
        <button className="primary" onClick={() => importPlaylist(source)}>
          <SquarePlay />
          Import playlist from YouTube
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
            <SongList list={results} />
          ) : (
            <div className="song-list">
              {results.map((item) => (
                <div className="track-row" key={item.id}>
                  <button
                    className="track-info"
                    onClick={() => {
                      if (kind === "artist") {
                        setQuery(item.title);
                        choose("song");
                      } else importPlaylist(item.id);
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
