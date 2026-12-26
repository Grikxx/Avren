import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, AudioLines, Headphones, Play, X } from "lucide-react";
import { useStudio } from "@/lib/studio";
import { setBarIcons } from "@/lib/android-session";
import { hourName, type Statistics } from "@/lib/statistics";
import { Artwork, CoverImage } from "./artwork";
import { amount, dateLabel, duration, percent, playLabel } from "./stats-overview";
import "./listening-recap.css";

export function ListeningRecap({ data, close, allTime }: {
  data: Statistics; close: () => void; allTime?: () => void;
}) {
  const { client, music, navigate, theme } = useStudio();
  const dialog = useRef<HTMLDialogElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (client !== "android" || theme !== "Paper") return;
    setBarIcons(false);
    return () => setBarIcons(true);
  }, [client, theme]);

  const { Songs, Artists, Hours, Days } = data.rankings;
  const { count, timed, seconds } = data.current;
  const songs = Songs.slice(0, 5);
  const track = songs[0]?.track;
  const artist = Artists[0];
  const hour = Hours[0];
  const day = Days[0];
  const chapters = track ? ["total", "song", ...(artist ? ["artist"] : []), "hour", "favorites"] : ["empty"];
  const chapter = chapters[index];
  const last = index === chapters.length - 1;
  const showTime = seconds > 0 && timed === count;
  const period = dateLabel(data.from, true) + (data.span === 1 ? "" : " – " + dateLabel(data.to, true));
  function move(delta: number) {
    setIndex(i => Math.min(chapters.length - 1, Math.max(0, i + delta)));
  }
  function next() {
    if (!last) return move(1);
    if (!track && allTime) return allTime();
    dialog.current?.close();
    if (track) music.play(track, songs.map(row => row.track!), false, false);
    else navigate("suggestions");
  }
  return <dialog ref={dialog} className="listening-recap" data-chapter={chapter}
    aria-label="Listening recap" onClose={close}
    onClick={e => { if (e.target === e.currentTarget) e.currentTarget.close(); }}
    onKeyDown={e => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        move(e.key === "ArrowLeft" ? -1 : 1);
      }
    }}>
    <div className="recap-frame">
      <div className="recap-steps" aria-hidden="true">
        {chapters.map((key, i) => <i key={key} className={i <= index ? "filled" : ""}/>)}
      </div>
      <header>
        <div><b><AudioLines/>Avren Recap</b><small>{period}</small></div>
        <button aria-label="Close recap" onClick={() => dialog.current?.close()}><X/></button>
      </header>
      <div className="recap-body" aria-live="polite" aria-atomic="true"
        onTouchStart={e => {
          const point = e.touches[0]!;
          start.current = e.touches.length === 1 ? { x:point.clientX, y:point.clientY } : null;
        }}
        onTouchEnd={e => {
          const point = e.changedTouches[0]!;
          if (!start.current) return;
          const dx = point.clientX - start.current.x;
          if (Math.abs(dx) > Math.max(44, Math.abs(point.clientY - start.current.y) * 1.5)) move(dx < 0 ? 1 : -1);
          start.current = null;
        }}>
        <section key={chapter}>
          {chapter === "empty" && <>
            <Headphones className="recap-empty"/>
            <h2>No plays in this period</h2>
            <p>Your recap uses songs from your listening history.</p>
          </>}
          {chapter === "total" && <>
            <div className="recap-stack">
              {songs.slice(0,3).map(row => <Artwork track={row.track!} key={row.id} size={512}/>)}
            </div>
            <strong>{showTime ? "Time spent listening" : "Your listening history"}</strong>
            <h2>{showTime ? duration(seconds) : playLabel(count)}</h2>
            <p>{showTime && playLabel(count) + " · "}{amount(data.songCount)} {data.songCount === 1 ? "song" : "songs"} · {amount(data.artistCount)} {data.artistCount === 1 ? "artist" : "artists"}</p>
          </>}
          {chapter === "song" && track && <>
            <div className="recap-record"><Artwork track={track} size={512}/></div>
            <strong>Your top song</strong>
            <h2 dir="auto">{track.title}</h2>
            <p dir="auto">{track.artist} · {playLabel(songs[0]!.count)}</p>
          </>}
          {chapter === "artist" && artist && <>
            <div className="recap-portrait"><CoverImage url={artist.artist?.coverUrl} size={512}/></div>
            <strong>Your top artist</strong>
            <h2 dir="auto">{artist.label}</h2>
            <p>{playLabel(artist.count)} · {percent(artist.count, count)} of your plays</p>
          </>}
          {chapter === "hour" && hour && day && <>
            <div className="recap-hours" aria-hidden="true">
              {Array.from({length:24}, (_,i) => {
                const row = Hours.find(h => h.id === hourName(i));
                return <i key={i} className={row === hour ? "peak" : ""} style={{height:100 * (row?.count ?? 0) / hour.count + "%"}}>
                  {i % 6 === 0 && <small>{hourName(i).slice(0,2)}</small>}
                </i>;
              })}
            </div>
            <strong>Your busiest hour</strong>
            <h2>{hour.label} – {hourName((parseInt(hour.id, 10) + 1) % 24)}</h2>
            <p>{playLabel(hour.count)} · {percent(hour.count, count)} of your plays</p>
            <p>Biggest day · {dateLabel(day.id, true)}<br/>{playLabel(day.count)}</p>
          </>}
          {chapter === "favorites" && <>
            <h2>Your top songs</h2>
            <ol>
              {songs.map((row, i) => <li key={row.id}>
                <em>{i + 1}</em><Artwork track={row.track!}/>
                <div><b dir="auto">{row.label}</b><small dir="auto">{row.track!.artist}</small></div>
                <span>{playLabel(row.count)}</span>
              </li>)}
            </ol>
          </>}
        </section>
      </div>
      <footer>
        {track && <button disabled={!index} onClick={() => move(-1)} aria-label="Previous recap slide"><ArrowLeft/></button>}
        {track && <small>{index + 1} / {chapters.length}</small>}
        <button className="recap-next" onClick={next}>
          {last && track ? <><Play fill="currentColor"/>Play top songs</> :
            <>{!last ? "Next" : allTime ? "See all time" : "Explore music"}<ArrowRight/></>}
        </button>
      </footer>
    </div>
  </dialog>;
}
