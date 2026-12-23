import { CoverImage } from "./artwork";
import { useState, type ReactNode } from "react";
import { ArrowDownRight, ArrowUpRight, ChartNoAxesColumn, Headphones, Play, Sparkles } from "lucide-react";
import type { Rank, Statistics } from "@/lib/statistics";
import { useStudio } from "@/lib/studio";
import { StationButton } from "./song-mixes";

export const amount = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
export const percent = (part: number, total: number) => total ? amount(100 * part / total) + "%" : "—";
export const dateLabel = (iso: string, year = false) => new Date(iso + "T12:00:00").toLocaleDateString(undefined,
  {day: "numeric", month: "short", year: year ? "numeric" : undefined});
export const playLabel = (n: number) => amount(n) + (n === 1 ? " play" : " plays");
export function duration(seconds: number) {
  const n = Math.round(seconds);
  if (seconds > 0 && n === 0) return "<1s";
  if (n < 60) return n + "s";
  return n < 3600 ? Math.floor(n / 60) + "m " + n % 60 + "s"
    : amount(Math.floor(n / 3600)) + "h " + Math.floor((n % 3600) / 60) + "m";
}
export const timing = (r: Pick<Rank, "timed" | "seconds">) => r.timed ? duration(r.seconds) : "—";
export const describe = (r: Pick<Rank, "count" | "timed" | "seconds">) => playLabel(r.count) + (r.timed ? " · " + timing(r) : "");

export function Figures({ items }: {items: [string, ReactNode][]}) {
  return <dl className="stats-figures">
    {items.map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function ActivityChart({ data, compare, title }: {data: Statistics; compare: boolean; title?:string}) {
  const [metric, select] = useState<"count" | "seconds">("count");
  const [highlight, focus] = useState<number>();
  const { timeline, current, previous, hourly } = data;
  const peak = Math.max(...timeline.map(p => p[metric]), 1);
  const change = current[metric] - previous[metric];
  const pointLabel = (p: typeof timeline[number]) => hourly ? p.start :
    dateLabel(p.start) + (p.start !== p.end ? " – " + dateLabel(p.end) : "");
  const active = timeline[highlight ?? -1];
  return <section className="stat-card activity-chart">
    {title && <h2 className="activity-heading">{title}</h2>}
    <div className="metric-switch" role="group" aria-label="Chart metric">
      <button aria-pressed={metric === "count"} onClick={() => select("count")}>
        <span><ChartNoAxesColumn/>Recorded plays</span><b>{amount(current.count)}</b>
      </button>
      <button aria-pressed={metric === "seconds"} disabled={!current.timed} onClick={() => select("seconds")}>
        <span><Headphones/>Listening time</span><b>{timing(current)}</b>
      </button>
    </div>
    <div className="chart-legend" aria-live="polite">
      {active ? <strong>{pointLabel(active)} · {describe(active)}</strong> :
        compare && previous[metric] && (metric === "count" || (previous.count === previous.timed && current.count === current.timed))
          ? <><strong className={change < 0 ? "decrease" : "increase"}>
            {change < 0 ? <ArrowDownRight/> : <ArrowUpRight/>}{percent(Math.abs(change), previous[metric])}
          </strong> vs. previous {data.span === 1 ? "day" : data.span + " days"}</>
          : <>{dateLabel(data.from,true)}{data.span > 1 && " – " + dateLabel(data.to,true)}</>}
    </div>
    <div className="activity-bars" aria-label={metric === "count" ? "Plays over time" : "Listening time over time"}
      role="group" onPointerLeave={() => focus(undefined)} onBlur={() => focus(undefined)}>
      {timeline.map((point, i) => (
        <button key={point.start} aria-label={pointLabel(point) + " · " + describe(point)}
          aria-pressed={i === highlight} onFocus={() => focus(i)} onClick={() => focus(i)}
          onPointerEnter={() => focus(i)}>
          <i className={point[metric] ? "filled" : ""} style={{height: 100 * point[metric] / peak + "%", animationDelay: i * 10 + "ms"}}/>
        </button>
      ))}
    </div>
    <div className="chart-axis">
      {[0, Math.floor(timeline.length / 2), timeline.length - 1].map((i, index) => {
        const point = timeline[i]!;
        return <span key={index}>{hourly ? point.start : dateLabel(index === 2 ? point.end : point.start)}</span>;
      })}
    </div>
    <Figures items={[["Songs", amount(data.songCount)], ["Artists",amount(data.artistCount)], ["Active days",amount(data.activeDays)], ["Sessions",amount(data.sessions)]]}/>
  </section>;
}

export function Favorite({ data }: {data: Statistics}) {
  const { viewArtist } = useStudio();
  const top = data.rankings.Artists[0];
  const artist = top?.artist;
  if (!artist || !top) return <StatsCover label="Discover" title="Find your next favorite" text="Explore a new mix in Suggestions."/>;
  return <section className="stat-favorite">
    <CoverImage url={artist.coverUrl} size={1080}/>
    <div className="eyebrow"><Sparkles/>Top artist</div>
    <div>
      <button className="favorite-name" onClick={() => viewArtist(artist.name, artist.id)}>
        {artist.name}
      </button>
      <p>{playLabel(top.count)} · {percent(top.count, data.current.count)} of your plays</p>
    </div>
    <StationButton artist={artist} songs={data.rankings.Songs.map(s => s.track!)}/>
  </section>;
}


export function StatsCover({ label, title, text, image, action, icon }: {
  label:string; title:string; text:string; image?:string; action?:ReactNode; icon?:ReactNode;
}) {
  const { navigate } = useStudio();
  return <section className="stat-favorite">
    <img alt="" draggable={false} src={image || "/art/concert.jpg"}/>
    <div className="eyebrow">{icon ?? <Sparkles/>}{label}</div>
    <div><h2 className="favorite-name">{title}</h2><p>{text}</p></div>
    {action ?? <button className="secondary" onClick={() => navigate("suggestions")}><Play fill="currentColor"/>Explore music</button>}
  </section>;
}
