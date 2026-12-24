import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AudioLines } from "lucide-react";
import { parseLyrics } from "@/lib/lyrics";
import { usePosition } from "@/lib/use-player";
import { useStudio } from "@/lib/studio";

type Props = { text: string; offset: number; source?: string };

function TimedWords({ words, offset }: { words: { at: number; text: string }[]; offset: number }) {
  const { music } = useStudio();
  const now = usePosition(music) + offset;
  return words.map((word, j) => (
    <span key={j} className={now < word.at ? "upcoming" : undefined}>{word.text}</span>
  ));
}

export function LyricLines({ text, offset, source }: Props) {
  const { music, motion } = useStudio();
  const { track } = music.state;
  const rows = useMemo(() => parseLyrics(text), [text]);
  const timed = rows.some((line) => line.at >= 0);
  // Only reconcile the sheet when the active line changes. Word timing
  // subscribes separately inside the single highlighted line.
  const { clock } = music;
  const currentLine = () => {
    const now = clock.read() + offset;
    for (let i = rows.length - 1; i >= 0; i--) {
      const at = rows[i]!.at;
      if (at >= 0 && at <= now) return i;
    }
    return -1;
  };
  const index = useSyncExternalStore(clock.subscribe, currentLine, currentLine);
  const list = useRef<HTMLDivElement>(null);
  const [following, follow] = useState(true);

  useEffect(() => {
    const container = list.current;
    if (!container || !following || !timed) return;
    const observer = new ResizeObserver(() => {
      const row = container.children[index] as HTMLElement | undefined;
      container.scrollTo({
        top: row
          ? row.offsetTop + (row.offsetHeight - container.clientHeight) / 2
          : 0,
        behavior: motion ? "smooth" : "instant",
      });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [following, index, motion, timed, rows]);

  function seek(at: number) {
    follow(true);
    music.apply({
      position: Math.min(track.duration || Infinity, Math.max(0, at - offset)),
    });
  }

  return (
    <div className="lyric-sheet">
      <div
        ref={list}
        className={"lyric-lines" + (timed ? " timed" : "")}
        onWheel={() => follow(false)}
        onTouchMove={() => follow(false)}
        onKeyDown={(e) => {
          if (
            [
              "ArrowDown",
              "ArrowUp",
              "PageDown",
              "PageUp",
              "Home",
              "End",
              "Tab",
            ].includes(e.key)
          )
            follow(false);
        }}
      >
        {rows.map(({ at, text, words }, i) => {
          if (at < 0)
            return (
              <p key={i} dir="auto">
                {text}
              </p>
            );
          const active = index === i;
          return (
            <button
              key={i}
              dir="auto"
              aria-current={active ? "true" : undefined}
              onClick={() => seek(at)}
            >
              {active && words && text
                ? <TimedWords words={words} offset={offset}/>
                : text || "♪"}
            </button>
          );
        })}
      </div>
      <div className="lyric-source">
        <small>{source}</small>
        {timed && !following && (
          <button onClick={() => follow(true)}>
            <AudioLines /> Follow lyrics
          </button>
        )}
      </div>
    </div>
  );
}
