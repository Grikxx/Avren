import { useMemo, useState } from "react";
import { playOrder } from "@/lib/playback";
import {
  AudioLines,
  GripVertical,
  ArrowDown,
  ArrowUp,
  Ellipsis,
  MicVocal,
  Pause,
  Play,
  Timer,
  X,
} from "lucide-react";
import { JamButton, ShareButton } from "./social";
import { askConfirm, askPrompt } from "./app-dialog";
import { StationControls } from "./song-mixes";
import { SongInfo } from "./artists";
import { ContinuousList } from "./list-tools";
import { isLocal } from "@/lib/local-audio";
import { usePosition } from "@/lib/use-player";
import { useStudio } from "@/lib/studio";
import { lengthLabel, time } from "@/lib/catalog";
import { Timeline, Transport } from "./player";
import { api, message } from "@/lib/api";

function LoopControls() {
  const { music } = useStudio();
  const {track} = music.state;
  const [marker, mark] = useState<{ id: string; position: number }>();
  const start = marker?.id === track.id ? marker.position : undefined;
  const { loop } = music.state;
  const position = usePosition(music);
  return (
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
  );
}

export function Queue() {
  const { music, library, update, notify, open, menu } = useStudio();
  const { track, speed, sleep, playing, shuffle } = music.state;
  const queue = useMemo(() => playOrder(music.state), [music.state]);
  function removeSongs(removed: Set<string>) {
    music.apply({
      queue: music.state.queue.filter(t => !removed.has(t.id)),
      order: shuffle ? queue.filter(t => !removed.has(t.id)).map(t => t.id) : [],
    });
  }

  const [minutes, set] = useState(30);
  const [selection, choose] = useState<string[] | null>(null);
  const [target, drop] = useState(-1);
  const checked = new Set(selection);
  const picked = selection ? queue.filter((t) => checked.has(t.id)) : [];
  const movable = picked.filter((t) => t.id !== track.id);
  function move(index: number, dir: number) {
    if (!dir || index + dir < 0 || index + dir >= queue.length) return;
    const next = [...queue];
    next.splice(index + dir, 0, ...next.splice(index, 1));
    music.apply(shuffle ? { order: next.map(t => t.id) } : { queue: next });
  }
  async function save() {
    const name = (await askPrompt("Playlist name", "My queue"))?.trim();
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
      <StationControls/>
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
      <LoopControls/>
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
                removeSongs(new Set(movable.map(t => t.id)));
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
              music.apply({ queue: [track], station: null, mix: null, suggestions: false, order: [] })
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
      <ContinuousList items={queue} height={56}>{(song,i) => {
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
                checked={checked.has(song.id)}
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
            <SongInfo
              track={song}
              active={track.id === song.id}
              onClick={() =>
                track.id === song.id
                  ? music.toggle()
                  : music.apply({ track: song, playing: true, position: 0, counted: false, loop: null })
              }
            >
              {track.id === song.id && playing ? <Pause /> : <Play />}
            </SongInfo>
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
                    removeSongs(new Set([song.id]))
                  }
                >
                  <X />
                </button>
              </>
            )}
          </div>
        );
      }}</ContinuousList>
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
      if (!(await askConfirm("Replace your saved Avren library with this backup?", { okLabel: "Replace", danger: true })))
        return;
      if (!(await update({ artistProfiles: [], artists: [], listens: [], hidden: [], ...payload })))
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
