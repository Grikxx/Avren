import { useState, useEffect, useRef, useMemo } from "react";
import { api, message } from "@/lib/api";
import { parseLyrics, rankLyrics, stamp, type Match } from "@/lib/lyrics";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { time } from "@/lib/catalog";
import { Search } from "lucide-react";

export function Lyrics() {
  const { music, owner } = useStudio();
  const id = "lyrics-" + owner + "-" + music.state.track.id;
  return <LyricsEditor key={id} id={id} />;
}

function LyricsEditor({ id }: { id: string }) {
  const { music, motion, open } = useStudio();
  const { track, position } = music.state;
  const [saved, store] = useState(() => localStorage.getItem(id) || "");
  const [text, write] = useState(saved);
  const [edit, change] = useState(!saved);
  const [offset, setOffset] = useState(
    () => Number(localStorage.getItem(id + "-offset")) || 0,
  );
  const [matches, show] = useState<Match[]>([]);
  const [status, tell] = useState("");
  const [pending, wait] = useState(false);
  const [title, setTitle] = useState(track.title);
  const [artist, setArtist] = useState(track.artist.replace(/ - Topic$/i, ""));
  const active = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const rows = useMemo(() => parseLyrics(edit ? "" : text), [text, edit]);
  const now = position + offset;
  const index = rows.reduce(
    (a, l, i) => (l.at >= 0 && l.at <= now ? i : a),
    -1,
  );
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    active.current?.scrollIntoView({
      block: "center",
      behavior: motion ? "smooth" : "instant",
    });
  }, [index, motion]);
  async function find() {
    const abort = new AbortController();
    request.current = abort;
    wait(true);
    tell("");
    show([]);
    try {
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
      if (value) localStorage.setItem(id, value);
      else localStorage.removeItem(id);
      store(value);
      write(value);
      change(!value);
      show([]);
      tell("");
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
    <>
      <h2>Lyrics</h2>
      <b>{track.title}</b>
      {edit ? (
        <>
          {!isLocal(track) && (
            <>
              <div className="compact">
                <button
                  disabled={pending || !title.trim() || !artist.trim()}
                  onClick={find}
                >
                  <Search />
                  {pending ? "Searching…" : "Find lyrics"}
                </button>
                <small>Artist and title go to LRCLIB.</small>
              </div>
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
                            : m.synced
                              ? "Synced"
                              : "Plain"}{" "}
                          · {m.artistName} · {m.albumName}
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
            <button onClick={() => insert(false)}>
              Stamp {time(position)}
            </button>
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
                  if (f.size > 120000)
                    return tell("Choose a smaller text file.");
                  const lyrics = await f.text();
                  if (lyrics.length > 40000)
                    return tell("Use at most 40,000 characters.");
                  write(lyrics);
                  tell("");
                }}
              />
            </label>
          </div>
          <div className="compact">
            <button disabled={!text.trim()} onClick={() => save(text)}>
              Save
            </button>
            {saved && (
              <button
                onClick={() => {
                  write(saved);
                  change(false);
                }}
              >
                Cancel
              </button>
            )}
            <button
              onClick={() => {
                if (!saved || confirm("Delete these lyrics from this device?"))
                  save("");
              }}
            >
              Clear
            </button>
          </div>
          <small>Saved on this device only.</small>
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
                  music.apply({
                    position: Math.min(
                      track.duration || Infinity,
                      Math.max(0, l.at - offset),
                    ),
                  })
                }
              >
                {i === index && l.words ? (
                  <span>
                    {l.words.map((word, j) => (
                      <span key={j} className={now < word.at ? "upcoming" : ""}>
                        {word.text}
                      </span>
                    ))}
                  </span>
                ) : (
                  l.text || "♪"
                )}
              </button>
            ))}
          </div>
          <div className="compact">
            <button onClick={() => change(true)}>Edit</button>
            <label>
              Offset (s){" "}
              <input
                type="number"
                step=".1"
                value={offset}
                onChange={(e) => {
                  setOffset(+e.target.value);
                  localStorage.setItem(id + "-offset", e.target.value);
                }}
              />
            </label>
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
          </div>
        </>
      )}
      <button className="text-btn" onClick={() => open("queue")}>
        Back to queue
      </button>
    </>
  );
}
