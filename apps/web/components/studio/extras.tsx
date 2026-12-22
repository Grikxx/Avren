import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  ArrowDown,
  ArrowUp,
  ChartNoAxesColumn,
  Check,
  Ellipsis,
  MicVocal,
  Pause,
  Play,
  Timer,
  X,
} from "lucide-react";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { time } from "@/lib/catalog";
import { Timeline, Transport } from "./player";
import { api, message } from "@/lib/api";

export function Queue() {
  const { music, library, update, notify, open, menu } = useStudio();
  const { queue, track, speed, sleep, playing } = music.state;
  const [minutes, set] = useState(30);
  function move(index: number, dir: number) {
    const next = [...queue];
    next.splice(index + dir, 0, ...next.splice(index, 1));
    music.apply({ queue: next });
  }
  function save() {
    const name = prompt("Playlist name", "My queue")?.trim();
    if (!name) return;
    const p = {
      id: "list-" + Date.now(),
      name: name.slice(0, 50),
      tracks: queue,
    };
    update({ ...library, playlists: [p, ...library.playlists] });
    notify("Queue saved");
    open("");
  }
  if (!track.id)
    return (
      <>
        <h2>Play queue</h2>
        <p>Choose a track in Search to start your queue.</p>
      </>
    );
  return (
    <>
      <h2>Play queue</h2>
      <Transport />
      <Timeline />
      <div className="compact">
        <select
          aria-label="Playback speed"
          value={speed}
          onChange={(e) => music.apply({ speed: +e.target.value })}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((rate) => (
            <option key={rate} value={rate}>
              {rate}× speed
            </option>
          ))}
        </select>
        <button onClick={() => open("lyrics")}>
          <MicVocal />
          Lyrics
        </button>
        {!music.remote && (
          <button onClick={() => open("sound")}>
            <AudioLines /> Sound
          </button>
        )}
        {!isLocal(track) && (
          <button onClick={() => menu(track)} title="Current song options">
            <Ellipsis />
          </button>
        )}
      </div>
      <details>
        <summary>
          <Timer size={16} />{" "}
          {sleep === -1
            ? "Stop after this song"
            : sleep > 0
              ? "Stop at " + new Date(sleep).toLocaleTimeString()
              : "Sleep timer"}
        </summary>
        <div className="compact">
          <input
            aria-label="Minutes until stop"
            type="number"
            min={1}
            max={480}
            value={minutes}
            onChange={(e) => set(+e.target.value)}
          />
          <button
            disabled={minutes < 1 || minutes > 480}
            onClick={() => music.apply({ sleep: Date.now() + minutes * 60000 })}
          >
            Set minutes
          </button>
          <button onClick={() => music.apply({ sleep: -1 })}>
            End of track
          </button>
          {!!sleep && (
            <button onClick={() => music.apply({ sleep: 0 })}>Off</button>
          )}
        </div>
      </details>
      <div className="compact">
        {!isLocal(track) && <button onClick={save}>Save as playlist</button>}
        <button
          onClick={() => music.apply({ queue: [track], suggestions: false })}
        >
          Clear others
        </button>
      </div>
      {queue.map((song, i) => (
        <div className="queue-row" key={song.id}>
          <button
            className={"track-info " + (track.id === song.id ? "accent" : "")}
            onClick={() =>
              track.id === song.id
                ? music.toggle()
                : music.play(song, queue, music.state.suggestions)
            }
          >
            {track.id === song.id && playing ? <Pause /> : <Play />}
            <span className="labels">
              <b>{song.title}</b>
              <small>{song.artist}</small>
            </span>
          </button>
          <button title="Move up" disabled={!i} onClick={() => move(i, -1)}>
            <ArrowUp />
          </button>
          <button
            title="Move down"
            disabled={i === queue.length - 1}
            onClick={() => move(i, 1)}
          >
            <ArrowDown />
          </button>
          <button
            title="Remove from queue"
            disabled={track.id === song.id}
            onClick={() =>
              music.apply({ queue: queue.filter((t) => t !== song) })
            }
          >
            <X />
          </button>
        </div>
      ))}
    </>
  );
}

type Line = { at: number; text: string };
function lines(text: string): Line[] {
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/);
      return m
        ? { at: Number(m[1]) * 60 + Number(m[2]), text: m[3] ?? "" }
        : { at: -1, text: line };
    });
}
export function Lyrics() {
  const { music, user, motion, open } = useStudio();
  const { track, position } = music.state;
  const key = "lyrics-" + (user?.id ?? "guest") + "-" + track.id;
  const [text, write] = useState("");
  const [edit, change] = useState(false);
  const [offset, setOffset] = useState(0);
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const data = localStorage.getItem(key) || "";
    write(data);
    setOffset(Number(localStorage.getItem(key + "-offset") || 0));
    change(!data);
  }, [key]);
  const rows = lines(text);
  const index = rows.reduce(
    (a, l, i) => (l.at >= 0 && l.at <= position + offset ? i : a),
    -1,
  );
  useEffect(() => {
    active.current?.scrollIntoView({
      block: "center",
      behavior: motion ? "smooth" : "instant",
    });
  }, [index, edit, motion]);
  return (
    <>
      <h2>Lyrics</h2>
      <b>{track.title}</b>
      {edit ? (
        <>
          <p>Paste your lyrics or timed LRC text. This stays on this device.</p>
          <textarea
            className="field"
            rows={9}
            maxLength={40000}
            value={text}
            onChange={(e) => write(e.target.value)}
            placeholder="[00:04.50] First line"
          />
          <div className="compact">
            <button
              onClick={() =>
                write(text + (text ? "\n" : "") + "[" + time(position) + "] ")
              }
            >
              Stamp {time(position)}
            </button>
            <button
              onClick={() => {
                localStorage.setItem(key, text);
                change(false);
              }}
            >
              Save
            </button>
            <button
              onClick={() => {
                localStorage.removeItem(key);
                write("");
              }}
            >
              Clear
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="lyric-lines">
            {rows.map((l, i) => (
              <button
                key={i}
                ref={i === index ? active : null}
                disabled={l.at < 0}
                className={i === index ? "accent" : ""}
                onClick={() =>
                  music.apply({ position: Math.max(0, l.at - offset) })
                }
              >
                {l.text}
              </button>
            ))}
          </div>
          <div className="compact">
            <button onClick={() => change(true)}>Edit</button>
            <label>
              Offset (s){" "}
              <input
                type="number"
                step=".5"
                value={offset}
                onChange={(e) => {
                  setOffset(+e.target.value);
                  localStorage.setItem(key + "-offset", e.target.value);
                }}
              />
            </label>
          </div>
        </>
      )}
      <button className="text-btn" onClick={() => open("queue")}>
        Back to queue
      </button>
    </>
  );
}

export function Stats() {
  const { library, music, open } = useStudio();
  const [days, range] = useState(30);
  const cutoff = Date.now() - days * 86400000;
  const events = library.listens?.filter((e) => e.at > cutoff) ?? [];
  function ranked(values: string[]) {
    const counts = new Map<string, number>();
    for (const item of values) counts.set(item, (counts.get(item) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }
  const artists = ranked(events.map((e) => e.artist));
  const songs = ranked(events.map((e) => e.id));
  const list = songs.flatMap(([id]) =>
    library.history.filter((t) => t.id === id),
  );
  return (
    <>
      <h2>
        <ChartNoAxesColumn /> Listening stats
      </h2>
      <div className="compact">
        {[7, 30, 365].map((d) => (
          <button
            className={d === days ? "accent" : ""}
            key={d}
            onClick={() => range(d)}
          >
            {d} days
          </button>
        ))}
      </div>
      <p>
        {events.length} plays · {artists.length} artists · {songs.length} songs
      </p>
      {artists.slice(0, 6).map(([a, n]) => (
        <div className="stat" key={a}>
          <div>
            {a}
            <b>{n}</b>
          </div>
          <span style={{ width: (100 * n) / artists[0]![1] + "%" }} />
        </div>
      ))}
      {list[0] && (
        <button
          className="primary"
          onClick={() => {
            music.play(list[0]!, list);
            open("");
          }}
        >
          Replay top songs
        </button>
      )}
      <p>Based on your most recent 500 plays.</p>
    </>
  );
}
export function Artists() {
  const { library, navigate, setQuery, update } = useStudio();
  return (
    <>
      <h2>Followed artists</h2>
      {!library.artists?.length && <p>Follow an artist from a song’s menu.</p>}
      {library.artists?.map((a) => (
        <div key={a} className="member">
          <button
            onClick={() => {
              setQuery(a);
              navigate("search");
            }}
          >
            {a}
          </button>
          <button
            title="Unfollow"
            onClick={() =>
              update({
                ...library,
                artists: library.artists?.filter((i) => i !== a),
              })
            }
          >
            <Check />
          </button>
        </div>
      ))}
    </>
  );
}
export function exportJSON(filename: string, data: unknown) {
  const href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = href;
  a.download = filename + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
export function Backups() {
  const { library, update, open, notify } = useStudio();
  const [input, setInput] = useState("");
  const [error, fail] = useState("");
  const [busy, work] = useState(false);
  async function load() {
    work(true);
    try {
      const payload = await api<typeof library>(
        "validate-library",
        JSON.parse(input),
      );
      if (!confirm("Replace your saved Avren library with this backup?"))
        return;
      if (!(await update(payload))) return fail("Backup could not be saved.");
      open("");
      notify("Import complete");
    } catch (e) {
      fail(message(e));
    } finally {
      work(false);
    }
  }
  return (
    <>
      <h2>Library backups</h2>
      <p>
        Your backup includes saved songs, history, stats, artists and playlists.
        It excludes messages and credentials.
      </p>
      <button
        className="secondary"
        onClick={() => exportJSON("Avren-library", library)}
      >
        Export JSON
      </button>
      <button
        className="text-btn"
        onClick={() => setInput(JSON.stringify(library))}
        type="button"
      >
        Show backup text to copy
      </button>
      <input
        aria-label="Choose backup"
        type="file"
        accept=".json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f && f.size < 768 * 1024) setInput(await f.text());
          else fail("Choose a backup under 768 KB.");
        }}
      />
      <textarea
        className="field"
        rows={4}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        placeholder="Paste backup JSON"
      />
      {error && <p role="alert">{error}</p>}
      <button
        className="primary"
        disabled={!input.trim() || busy}
        onClick={load}
      >
        Import
      </button>
    </>
  );
}
