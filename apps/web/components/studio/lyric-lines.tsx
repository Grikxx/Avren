import { useEffect, useMemo, useRef, useState } from "react";
import { AudioLines } from "lucide-react";
import { parseLyrics } from "@/lib/lyrics";
import { usePosition } from "@/lib/use-player";
import { useStudio } from "@/lib/studio";

type Props = { text: string; offset: number; source?: string };

export function LyricLines({ text, offset, source }: Props) {
  const { music, motion } = useStudio();
  const { track } = music.state;
  const position = usePosition(music);
  const rows = useMemo(() => parseLyrics(text), [text]);
  const timed = rows.some((line) => line.at >= 0);
  const now = position + offset;
  const index = rows.reduce(
    (current, line, i) => (line.at >= 0 && line.at <= now ? i : current),
    -1,
  );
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
                ? words.map((word, j) => (
                    <span
                      key={j}
                      className={now < word.at ? "upcoming" : undefined}
                    >
                      {word.text}
                    </span>
                  ))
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
