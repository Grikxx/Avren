import { ArtistLinks } from "./artists";
import { Artwork } from "./artwork";
import { askConfirm } from "./app-dialog";
import { useState, useEffect, useRef } from "react";
import { ListMusic, Music2, SlidersHorizontal, Search, X } from "lucide-react";
import { api, message } from "@/lib/api";
import { lyricQuery, rankLyrics, stamp, type Match } from "@/lib/lyrics";
import { cachedLyrics, loadLyrics, type LyricSheet } from "@/lib/lyric-lookup";
import { isLocal } from "@/lib/local-audio";
import { usePosition } from "@/lib/use-player";
import { useStudio } from "@/lib/studio";
import { time } from "@/lib/catalog";
import { Timeline, Transport, Recovery } from "./player";
import { LyricLines } from "./lyric-lines";
import "./lyrics.css";

export function Lyrics() {
  const { music, owner } = useStudio();
  const id = "lyrics-" + owner + "-" + music.state.track.id;
  return <LyricsScreen key={id} id={id} />;
}

function LyricsScreen({ id }: { id: string }) {
  const { music, open, owner, incognito, preloads } = useStudio();
  const { track } = music.state;
  const [saved, store] = useState(() => localStorage.getItem(id) || "");
  const [sheet, show] = useState<LyricSheet | undefined>(() => saved ? undefined : cachedLyrics(track, owner));
  const [editing, edit] = useState(false);
  const [offset, adjust] = useState(
    () => Number(localStorage.getItem(id + "-offset")) || 0,
  );
  const local = isLocal(track);
  const text = saved || sheet?.text || "";
  const [attempt, retry] = useState(0);
  const { title, artist, duration, id: songId } = track;

  useEffect(() => {
    if (!songId || saved || editing || local) return;
    const abort = new AbortController();
    // Skip transient tracks while stepping through the queue.
    const timer = setTimeout(() => {
      void (incognito
        ? loadLyrics(track, owner, true, abort.signal)
        : preloads.sheet(track, owner))
        .then((next) => {
          if (!abort.signal.aborted) show(next);
        })
        .catch((err) => {
          if (!abort.signal.aborted) show({ text: "", notice: message(err) });
        });
    }, incognito ? 180 : 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [
    songId,
    artist,
    title,
    duration,
    owner,
    saved,
    editing,
    local,
    incognito,
    attempt,
    preloads,
    track,
  ]);

  return (
    <div className="lyric-view">
      <img draggable={false} key={songId} className="lyric-wash" alt="" src={track.coverUrl} />
      <div className="lyric-layout">
        <div className="lyric-record">
          <header className="lyric-heading">
            <Artwork track={track} size={512}/>
            <div className="labels">
              <b dir="auto">{title}</b>
              <small dir="auto"><ArtistLinks track={track} /></small>
            </div>
          </header>
          <div className="lyric-controls">
            <Recovery />
            <Timeline />
            <Transport />
          </div>
        </div>
        <div className="lyric-actions">
          <button
            title="Back to queue"
            aria-label="Back to queue"
            onClick={() => open("queue")}
          >
            <ListMusic />
          </button>
          <button
            title="Edit lyrics"
            aria-label="Edit lyrics"
            aria-pressed={editing}
            onClick={() => edit(!editing)}
          >
            <SlidersHorizontal />
          </button>
          <button title="Close" aria-label="Close" onClick={() => open("")}>
            <X />
          </button>
        </div>
        <section className="lyric-body" aria-label="Song lyrics">
          {editing ? (
            <LyricsEditor
              initial={text}
              alternatives={sheet?.alternatives}
              saved={!!saved}
              cancel={() => edit(false)}
              offset={offset}
              setOffset={(value) => {
                localStorage.setItem(id + "-offset", String(value));
                adjust(value);
              }}
              commit={(value) => {
                if (value) localStorage.setItem(id, value);
                else localStorage.removeItem(id);
                store(value);
                edit(false);
              }}
            />
          ) : text ? (
            <LyricLines
              text={text}
              offset={offset}
              source={saved ? "On this device" : sheet?.source}
            />
          ) : (
            <div className="lyric-empty">
              <Music2 />
              <h2 role="status">
                {local
                  ? "Add lyrics from your device"
                  : sheet?.notice || "Finding lyrics…"}
              </h2>
              {(sheet || local) && (
                <div className="compact">
                  {!local && (
                    <button
                      onClick={() => {
                        show(undefined);
                        retry((n) => n + 1);
                      }}
                    >
                      Retry
                    </button>
                  )}
                  <button onClick={() => edit(true)}>
                    {local
                      ? "Import LRC"
                      : sheet?.alternatives?.length
                        ? "Choose a version"
                        : "Search or import"}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function LyricsEditor({
  initial,
  alternatives,
  saved,
  commit,
  cancel,
  offset,
  setOffset,
}: {
  initial: string;
  alternatives?: Match[];
  saved: boolean;
  commit: (value: string) => void;
  cancel: () => void;
  offset: number;
  setOffset: (n: number) => void;
}) {
  const { music } = useStudio();
  const { track } = music.state;
  const position = usePosition(music);
  const [text, write] = useState(initial);
  const [matches, show] = useState<Match[]>(alternatives ?? []);
  const [status, tell] = useState("");
  const [pending, wait] = useState(false);
  const query = lyricQuery(track);
  const [title, setTitle] = useState(query.title);
  const [artist, setArtist] = useState(query.artist);
  const editor = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function find(youtube: boolean) {
    const abort = new AbortController();
    request.current = abort;
    wait(true);
    tell("");
    show([]);
    try {
      if (youtube) {
        const sheet = await api<LyricSheet>(
          "lyrics/youtube",
          { id: track.id },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        write(sheet.text);
        tell(
          "From " +
            sheet.source +
            ". Save to keep these lyrics on this device.",
        );
        return;
      }
      const list = await api<Match[]>(
        "lyrics",
        { artist, title },
        abort.signal,
      );
      if (abort.signal.aborted) return;
      show(rankLyrics(list, track.duration));
      if (!list.length)
        tell("No lyrics found. Edit the title or artist and try again.");
    } catch (e) {
      if (!abort.signal.aborted) tell(message(e));
    } finally {
      if (!abort.signal.aborted) wait(false);
    }
  }
  function save(value: string) {
    try {
      commit(value);
    } catch {
      tell("Couldn’t save lyrics. Check device storage.");
    }
  }
  function insert(word: boolean) {
    const area = editor.current!;
    const pos = area.selectionStart;
    const at = stamp(position);
    const token = word ? "<" + at + ">" : "[" + at + "] ";
    const atIndex = word ? pos : text.lastIndexOf("\n", pos - 1) + 1;
    const result = text.slice(0, atIndex) + token + text.slice(atIndex);
    if (result.length > 40000) return;
    write(result);
    const next = word ? pos + token.length : result.indexOf("\n", atIndex);
    requestAnimationFrame(() => {
      const caret = next < 0 ? result.length : word ? next : next + 1;
      area.focus();
      area.setSelectionRange(caret, caret);
    });
  }

  return (
    <div className="lyric-editor">
      <h2>Lyrics</h2>
      {!isLocal(track) && (
        <>
          <div className="compact">
            <button
              disabled={pending || !title.trim() || !artist.trim()}
              onClick={() => find(false)}
            >
              <Search />
              {pending ? "Searching…" : "Find lyrics"}
            </button>
            <button disabled={pending} onClick={() => find(true)}>
              YouTube Music
            </button>
          </div>
          <small>Find lyrics sends the artist and title to LRCLIB.</small>
          <details>
            <summary>Edit search</summary>
            <div className="stack">
              <input
                value={title}
                maxLength={200}
                aria-label="Lyrics title"
                onChange={(e) => setTitle(e.target.value)}
              />
              <input
                value={artist}
                maxLength={120}
                aria-label="Lyrics artist"
                onChange={(e) => setArtist(e.target.value)}
              />
            </div>
          </details>
          {!!matches.length && (
            <div className="import-songs">
              {matches.map((m) => (
                <button
                  key={m.id}
                  className="action"
                  onClick={() => {
                    if (m.instrumental) {
                      tell("This version is instrumental.");
                      return;
                    }
                    write(m.text);
                    show([]);
                    tell(
                      "From LRCLIB. Save to keep these lyrics on this device.",
                    );
                  }}
                >
                  <span className="labels">
                    <b>
                      {m.trackName} · {m.duration ? time(m.duration) : "–"}
                    </b>
                    <small>
                      {m.instrumental
                        ? "Instrumental"
                        : m.wordSync
                          ? "Word sync"
                          : m.synced
                            ? "Synced"
                            : "Plain"}{" "}
                      · {m.artistName}
                      {m.albumName && " · " + m.albumName}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {status && <p role="status">{status}</p>}
      <textarea
        ref={editor}
        aria-label="Lyrics text"
        className="field"
        rows={7}
        maxLength={40000}
        value={text}
        onChange={(e) => write(e.target.value)}
        placeholder="[00:04.50] Paste lyrics or import an LRC file"
      />
      <div className="compact">
        <button onClick={() => insert(false)}>Stamp {time(position)}</button>
        <button onClick={() => insert(true)}>Stamp word</button>
        <label>
          Import LRC
          <input
            type="file"
            hidden
            accept=".lrc,.txt,text/plain"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > 120000) return tell("Choose a smaller text file.");
              try {
                const lyrics = await f.text();
                if (lyrics.length > 40000)
                  return tell("Use at most 40,000 characters.");
                write(lyrics);
                tell("");
              } catch {
                tell("Couldn’t read the lyrics file.");
              }
            }}
          />
        </label>
      </div>
      <div className="compact">
        <button
          className="primary"
          disabled={!text.trim()}
          onClick={() => save(text)}
        >
          Save
        </button>

        <button onClick={cancel}>Cancel</button>
        <button onClick={() => write("")}>Clear</button>
        {saved && (
          <button
            onClick={async () => {
              if (await askConfirm("Remove the lyrics saved on this device?", { okLabel: "Remove" })) save("");
            }}
          >
            Remove saved lyrics
          </button>
        )}
      </div>
      <div className="compact">
        <label>
          Offset (s)
          <input
            type="number"
            step=".1"
            defaultValue={offset}
            onChange={(e) => {
              try {
                setOffset(Number(e.target.value));
              } catch {
                tell("Couldn’t save the offset. Check device storage.");
              }
            }}
          />
        </label>
        {!!text && (
          <button
            onClick={() => {
              const a = document.createElement("a");
              a.href = URL.createObjectURL(
                new Blob([text], { type: "text/plain" }),
              );
              a.download = track.title + ".lrc";
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            Export
          </button>
        )}
      </div>
      <small>Saved on this device only.</small>
    </div>
  );
}
