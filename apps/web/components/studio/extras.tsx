import { useState } from "react";
import {
  AudioLines,
  GripVertical,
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
import { JamButton, ShareButton } from "./social";
import { usePages } from "./list-tools";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { ranked, topSongs, localDay } from "@/lib/listening";
import { lengthLabel, time } from "@/lib/catalog";
import { Timeline, Transport } from "./player";
import { api, message } from "@/lib/api";

export function Queue() {
  const { music, library, update, notify, open, menu } = useStudio();
  const { queue, track, speed, sleep, playing } = music.state;
  const { first, rows, pager } = usePages(queue);
  const [minutes, set] = useState(30);
  const [selection, choose] = useState<string[] | null>(null);
  const [target, drop] = useState(-1);
  const [marker, mark] = useState<{ id: string; position: number }>();
  const start = marker?.id === track.id ? marker.position : undefined;
  const picked = queue.filter((t) => selection?.includes(t.id));
  const movable = picked.filter((t) => t.id !== track.id);
  const { position, loop } = music.state;
  function move(index: number, dir: number) {
    if (!dir || index + dir < 0 || index + dir >= queue.length) return;
    const next = [...queue];
    next.splice(index + dir, 0, ...next.splice(index, 1));
    music.apply({ queue: next, shuffle: false });
  }
  async function save() {
    const name = prompt("Playlist name", "My queue")?.trim();
    if (!name) return;
    const p = {
      id: "list-" + Date.now(),
      name: name.slice(0, 50),
      tracks: selection ? picked : queue,
    };
    if (!(await update({ ...library, playlists: [p, ...library.playlists] })))
      return;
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
        {!isLocal(track) && (
          <>
            <JamButton />
            <ShareButton
              item={{ kind: "queue", title: "Play queue", tracks: queue }}
            />
          </>
        )}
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
      <details>
        <summary>
          {loop
            ? "Loop " + time(loop[0]) + " – " + time(loop[1])
            : "Repeat a section"}
        </summary>
        <div className="compact">
          <button
            onClick={() => {
              mark({ position, id: track.id });
              music.apply({ loop: null });
            }}
          >
            Set A {start !== undefined && time(start)}
          </button>
          <button
            disabled={start === undefined || position < start + 0.5}
            onClick={() =>
              music.apply({ loop: [start!, position], position: start })
            }
          >
            Set B
          </button>
          {loop && (
            <button
              onClick={() => {
                mark(undefined);
                music.apply({ loop: null });
              }}
            >
              Off
            </button>
          )}
        </div>
      </details>
      <div className="compact">
        <button onClick={() => choose(selection ? null : [])}>
          {selection ? "Done" : "Select"}
        </button>
        {!isLocal(track) && (
          <button disabled={!!selection && !picked.length} onClick={save}>
            Save as playlist
          </button>
        )}
        {selection ? (
          <>
            <button
              disabled={!movable.length}
              onClick={() => {
                music.addMany(movable, true);
                choose(null);
              }}
            >
              Play next
            </button>
            <button
              disabled={!movable.length}
              onClick={() => {
                music.apply({
                  queue: queue.filter((t) => !movable.includes(t)),
                });
                choose(null);
              }}
            >
              Remove {movable.length}
            </button>
            <button
              onClick={() =>
                choose(
                  picked.length === queue.length ? [] : queue.map((t) => t.id),
                )
              }
            >
              Toggle all
            </button>
          </>
        ) : (
          <button
            onClick={() =>
              music.apply({ queue: [track], suggestions: false, order: [] })
            }
          >
            Clear others
          </button>
        )}
      </div>
      <small>
        {queue.length} songs ·{" "}
        {lengthLabel(queue.reduce((sum, t) => sum + t.duration, 0))}
        {music.state.shuffle ? " · Shuffled" : ""}
      </small>
      {pager}
      {rows.map((song, index) => {
        const i = first + index;
        return (
          <div
            className={"queue-row " + (target === i ? "drop-here" : "")}
            key={song.id}
            data-index={i}
          >
            {selection ? (
              <input
                type="checkbox"
                aria-label={"Select " + song.title}
                checked={selection.includes(song.id)}
                onChange={(e) =>
                  choose(
                    e.target.checked
                      ? [...selection, song.id]
                      : selection.filter((id) => id !== song.id),
                  )
                }
              />
            ) : (
              <button
                className="grip"
                title={"Drag to move " + song.title}
                aria-label={"Reorder " + song.title + " with arrow keys"}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                    e.preventDefault();
                    move(i, e.key === "ArrowUp" ? -1 : 1);
                  }
                }}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drop(i);
                }}
                onPointerMove={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  const row = document
                    .elementFromPoint(e.clientX, e.clientY)
                    ?.closest<HTMLElement>("[data-index]");
                  if (row) {
                    drop(Number(row.dataset.index));
                    row.scrollIntoView({ block: "nearest" });
                  }
                }}
                onPointerCancel={() => drop(-1)}
                onPointerUp={() => {
                  if (target !== -1) move(i, target - i);
                  drop(-1);
                }}
              >
                <GripVertical />
              </button>
            )}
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
            {!selection && (
              <>
                <button
                  title="Move up"
                  disabled={!i}
                  onClick={() => move(i, -1)}
                >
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
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

export function Stats() {
  const { library, music, open, update, navigate } = useStudio();
  const [days, range] = useState(30);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [view, choose] = useState("Artists");
  const cutoff = Date.now() - days * 86400000;
  const events = (library.listens ?? []).filter((e) =>
    days > 0
      ? e.at >= cutoff
      : (!from || localDay(e.at) >= from) && (!to || localDay(e.at) <= to),
  );
  const artists = ranked(events.map((e) => e.artist));
  const songs = topSongs(events, library);
  const list = songs.map((row) => row.track);
  const dates = ranked(events.map((e) => localDay(e.at)));
  const hours = ranked(
    events.map(
      (e) => String(new Date(e.at).getHours()).padStart(2, "0") + ":00",
    ),
  );
  const data =
    view === "Songs"
      ? songs.map(({ track, count }): [string, number] => [
          track.title + " · " + track.artist,
          count,
        ])
      : view === "Days"
        ? dates
        : view === "Hours"
          ? hours
          : artists;
  const label = days
    ? days + " days"
    : from || to
      ? [from || "Start", to || "Today"].join(" – ")
      : "All plays";
  return (
    <>
      <h2>
        <ChartNoAxesColumn /> Listening stats
      </h2>
      <div className="compact">
        {[7, 30, 365, 0].map((d) => (
          <button aria-pressed={d === days} key={d} onClick={() => range(d)}>
            {d ? d + " days" : "Custom"}
          </button>
        ))}
      </div>
      {!days && (
        <div className="compact stat-dates">
          <input
            aria-label="Start date"
            type="date"
            max={to}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <input
            aria-label="End date"
            type="date"
            min={from}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </div>
      )}
      <p>
        {events.length} plays · {artists.length} artists · {songs.length} songs
        · {dates.length} active days
      </p>
      <div className="compact">
        {["Artists", "Songs", "Days", "Hours"].map((item) => (
          <button
            key={item}
            aria-pressed={view === item}
            onClick={() => choose(item)}
          >
            {item}
          </button>
        ))}
      </div>
      {data.slice(0, 8).map(([a, n], i) => (
        <div className="stat" key={i}>
          <div>
            {a}
            <b>{n}</b>
          </div>
          <span style={{ width: (100 * n) / data[0]![1] + "%" }} />
        </div>
      ))}
      {list[0] && (
        <>
          <button
            className="primary"
            onClick={() => {
              music.play(list[0]!, list, false, false);
              open("");
            }}
          >
            Replay top songs
          </button>
          <div className="compact">
            <button
              onClick={async () => {
                const id = "list-" + Date.now();
                if (
                  await update({
                    ...library,
                    playlists: [
                      {
                        id,
                        name: "Replay · " + label,
                        tracks: list.slice(0, 50),
                      },
                      ...library.playlists,
                    ],
                  })
                )
                  navigate(id);
              }}
            >
              Save top {Math.min(50, list.length)}
            </button>
            <button
              onClick={() =>
                exportJSON("Avren-listening", {
                  period: label,
                  artists,
                  songs,
                  dates,
                  hours,
                })
              }
            >
              Export stats
            </button>
          </div>
        </>
      )}
      <small>Based on your most recent 500 plays.</small>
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
              const known = [
                ...library.likes,
                ...library.history,
                ...library.playlists.flatMap((p) => p.tracks),
              ].find((t) => t.artist === a && t.artistId);
              if (known) navigate("artist-" + known.artistId);
              else {
                setQuery(a);
                navigate("search");
              }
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
      if (!(await update({ artists: [], listens: [], hidden: [], ...payload })))
        return fail("Backup could not be saved.");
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
          if (f && f.size < 24 * 1024 * 1024) setInput(await f.text());
          else fail("Choose a backup under 24 MB.");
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
