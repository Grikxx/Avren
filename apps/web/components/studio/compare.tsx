import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, CalendarDays, Check, RefreshCw, Users } from "lucide-react";
import { api, message } from "@/lib/api";
import { localDay } from "@/lib/listening";
import { statistics, type Statistics } from "@/lib/statistics";
import { useStudio } from "@/lib/studio";
import { useMatches } from "./challenges";
import { ActivityChart, amount, duration, Favorite, Figures, percent, playLabel, StatsCover, timing } from "./stats-overview";
import { useFriends } from "./social";

type Comparison = { id:string; name:string; status:"received"|"sent"|"active" };
export const useComparisons = (show:boolean) => useMatches<Comparison>("comparisons", show);
type Totals = {
  plays:number; songs:number; days:number; completed:number; skipped:number;
  seconds:number; timed:number;
};
type Report = { from:number; to:number; totals:[Totals, Totals] };
type Metric = [string, number | null, number | null, ("time" | "percent")?];

function format(n:number | null, unit:Metric[3]) {
  if (n == null) return "—";
  if (unit === "time") return duration(n);
  return n.toLocaleString(undefined,{maximumFractionDigits:1}) + (unit === "percent" ? "%" : "");
}

const shortDate = (iso:string) => new Date(iso+"T12:00:00").toLocaleDateString(undefined,{month:"short",day:"numeric"});
function dateRange(stats:Statistics) {
  const show = (iso:string) => new Date(iso+"T12:00:00").toLocaleDateString(undefined,{
    month:"short",day:"numeric",year:stats.span>300 || stats.from.slice(0,4)!==stats.to.slice(0,4) ? "2-digit" : undefined,
  });
  return stats.from === stats.to ? show(stats.from) : show(stats.from) + " – " + show(stats.to);
}

function ComparisonChart({ a,b }: {a:Statistics;b:Statistics}) {
  const [metric, select] = useState<"count"|"seconds">("count");
  const [hover, highlight] = useState<number>();
  const points = a.timeline;
  const peak = Math.max(1,...[...points,...b.timeline].map(p => p[metric]));
  const sameSize = a.span === b.span;
  const change = a.current[metric] - b.current[metric];
  const complete = metric === "count" || (a.current.count === a.current.timed && b.current.count === b.current.timed);
  const text = (n:number) => metric === "seconds" ? duration(n) : playLabel(n);
  const label = (p:typeof points[number]) => a.hourly ? p.start : shortDate(p.start)+(p.start===p.end ? "" : "–"+shortDate(p.end));
  const both = (x:number,y:number) => <>{amount(x)} <small> / {amount(y)}</small></>;
  return <section className="stat-card activity-chart">
    <header className="score-head">
      <h2>Listening trends</h2>
      <div className="rank-sort">
        <button aria-pressed={metric === "count"} onClick={() => select("count")}>Plays</button>
        <button aria-pressed={metric === "seconds"} disabled={!a.current.timed && !b.current.timed} onClick={() => select("seconds")}>Time</button>
      </div>
    </header>
    <div className="metric-switch compare-numbers">
      {[a,b].map((data,i) => <div key={i}>
        <span><i/>{dateRange(data)}</span>
        <b>{metric === "count" ? amount(data.current.count) : timing(data.current)}</b>
      </div>)}
    </div>
    <div className="chart-legend" aria-live="polite">
      {hover !== undefined && points[hover] ?
        [points[hover]!, ...(sameSize ? [b.timeline[hover]!] : [])].map((p,i) =>
          <strong key={i}>{label(p)} · {text(p[metric])}</strong>) :
        !sameSize ? "Different lengths · Showing the first period below" :
        !complete ? "Listening time includes timed plays only." :
        change === 0 ? "Both periods have the same total." :
        <><strong>{change > 0 ? <ArrowUpRight/> : <ArrowDownRight/>}
          {b.current[metric] ? percent(Math.abs(change), b.current[metric]) : "+" + text(change)}</strong>
          {change > 0 ? "higher" : "lower"} in the first period</>}
    </div>
    <div className="activity-bars compare-bars" onPointerLeave={() => highlight(undefined)} onBlur={() => highlight(undefined)}>
      {points.map((p,i) => {
        const pair = sameSize ? [p,b.timeline[i]!] : [p];
        return <button key={i} onFocus={() => highlight(i)} onPointerEnter={() => highlight(i)} onClick={() => highlight(i)}
          aria-label={pair.map(item => label(item) + " " + text(item[metric])).join(" vs ")}>
          {pair.map((item,j) => <i key={j} className={item[metric] ? "filled" : ""}
            style={{height:100*item[metric]/peak+"%",animationDelay:i*10+"ms"}}/>)}
        </button>;
      })}
    </div>
    <div className="chart-axis"><span>{a.hourly ? "00:00" : "Day 1"}</span><span>{a.hourly ? "12:00" : "Day " + Math.ceil(a.span/2)}</span><span>{a.hourly ? "23:00" : "Day " + a.span}</span></div>
    <Figures items={[["Songs",both(a.songCount,b.songCount)],["Artists",both(a.artistCount,b.artistCount)],
      ["Active days",both(a.activeDays,b.activeDays)],["Sessions",both(a.sessions,b.sessions)]]}/>
  </section>;
}

function SideBySide({left,right,a,b,extra=[]}: {left:string;right:string;a:Totals;b:Totals;extra?:Metric[]}) {
  const avg = (n:number,d:number) => d ? n/d : null;
  const groups:[string,Metric[]][] = [
    ["Listening",[
      ["Plays",a.plays,b.plays],
      ["Listening time",a.timed ? a.seconds : null,b.timed ? b.seconds : null,"time"],
      ["Different songs",a.songs,b.songs],
      ["Active days",a.days,b.days],
      ["Plays per active day",avg(a.plays,a.days),avg(b.plays,b.days)],
    ]],
    ["Play habits",[
      ["Average listen",avg(a.seconds,a.timed),avg(b.seconds,b.timed),"time"],
      ["Completed plays",a.completed,b.completed],
      ["Completion rate",avg(100*a.completed,a.plays),avg(100*b.completed,b.plays),"percent"],
      ["Early skips",a.skipped,b.skipped],
      ["Skip rate",avg(100*a.skipped,a.plays),avg(100*b.skipped,b.plays),"percent"],
    ]],
  ];
  if (extra.length) groups.push(["Music discovery",extra.slice(0,5)],["Listening patterns",extra.slice(5)]);
  return <>
    <div className="stats-pair">
      {groups.map(([title,rows]) => <section className="stat-card comparison" key={title}>
        <h2>{title}</h2>
        <header><b>{left}</b><b>{right}</b></header>
        {rows.map(([name,x,y,unit]) => {
          const total = (x ?? 0) + (y ?? 0);
          return <div key={name} className="compare-line">
            <b>{format(x,unit)}</b><span>{name}</span><b>{format(y,unit)}</b>
            <div>{total > 0 && x != null && y != null && <>
              <i style={{flex:x}}/><i style={{flex:y}}/>
            </>}</div>
          </div>;
        })}
      </section>)}
    </div>
    {(a.timed < a.plays || b.timed < b.plays) && <p className="data-note">
      Listening time includes {a.timed} of {a.plays} plays on the left and {b.timed} of {b.plays} on the right.
    </p>}
  </>;
}
function dateBefore(offset:number) {
  const date = new Date();
  date.setDate(date.getDate()-offset);
  return localDay(date.getTime());
}
const ranges = (days:number) => [
  {days:-1,from:dateBefore(days-1),to:dateBefore(0)},
  {days:-1,from:dateBefore(2*days-1),to:dateBefore(days)},
];
const summarize = (data:Statistics):Totals => ({
  plays:data.current.count, seconds:data.current.seconds, timed:data.current.timed,
  days:data.activeDays, songs:data.songCount, completed:data.completed, skipped:data.skipped,
});

function PersonalComparison() {
  const { library } = useStudio();
  const [days, choose] = useState(30);
  const [dates, change] = useState(() => ranges(30));
  const data = useMemo(() => {
    if (dates.some(d => !d.from || !d.to || d.from > d.to || d.to > dateBefore(0))) return;
    return dates.map(d => statistics(library,d));
  },[library,dates]);
  const a = data?.[0], b = data?.[1];
  return <>
    <div className="stat-period compare-period" role="group" aria-label="Comparison periods">
      {[[7,"7 days"],[30,"30 days"],[365,"1 year"],[0,"Custom"]].map(([d,label]) =>
        <button key={d} aria-pressed={days === d} onClick={() => {
          choose(Number(d)); if (d) change(ranges(Number(d)));
        }}>{label}</button>)}
    </div>
    {!days &&
      <div className="compare-dates">{dates.map((range,i) => (
        <div key={i} className="stat-dates">
          {(["from","to"] as const).map(key => <label key={key}>
            {(i ? "Right" : "Left") + (key === "from" ? " start" : " end")}
            <input type="date" value={range[key]} max={key==="from" ? range.to : dateBefore(0)}
              min={key==="to" ? range.from : undefined}
              onChange={e => change(dates.map((r,j) => i===j ? {...r,[key]:e.target.value} : r))}/>
          </label>)}
        </div>
      ))}</div>}
    {a && b ? <>
      <div className="stat-overview">
        <ComparisonChart a={a} b={b}/>
        <Favorite data={a}/>
      </div>
      <SideBySide left={dateRange(a)} right={dateRange(b)}
      a={summarize(a)} b={summarize(b)} extra={[
        ["Artists",a.artistCount,b.artistCount],["Albums",a.rankings.Albums.length,b.rankings.Albums.length],
        ["First plays",a.discoveries,b.discoveries],["Replays",a.replays,b.replays],
        ["Collaborations",a.collaborations,b.collaborations],
        ["Sessions",a.sessions,b.sessions],["Best streak",a.bestStreak,b.bestStreak],["Liked plays",a.favorites,b.favorites],
        ["Jam plays",a.jam,b.jam],
      ]}/></> : <p role="alert">Choose two valid date ranges ending today or earlier.</p>}
  </>;
}

function FriendResults({ row }: {row:Comparison}) {
  const [report, show] = useState<Report>();
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    api<Report>("comparisons/" + row.id,undefined,request.signal).then(data => {
      if (!request.signal.aborted) {show(data);fail("");}
    }).catch(e => {if (!request.signal.aborted) {show(undefined);fail(message(e));}});
    return () => request.abort();
  },[row.id,revision]);
  const a = report?.totals[0], b = report?.totals[1];
  if (!a || !b) return <p role="status">{error || "Loading comparison…"}</p>;
  const metrics: Metric[] = [["Plays",a.plays,b.plays],["Songs",a.songs,b.songs],["Days",a.days,b.days],
    ["Full plays",a.completed,b.completed],["Skips",a.skipped,b.skipped]];
  return <>
    <div className="stat-overview">
      <section className="stat-card activity-chart">
        <header className="score-head"><h2>Last 30 days · UTC</h2>
          <button onClick={() => refresh(n => n+1)}><RefreshCw/>Refresh</button>
        </header>
        <div className="metric-switch compare-numbers">
          <div><span><i/>You</span><b>{amount(a.plays)}</b></div>
          <div><span><i/>@{row.name}</span><b>{amount(b.plays)}</b></div>
        </div>
        <div className="chart-legend">Plays · Each pair of bars uses its own scale</div>
        <div className="activity-bars compare-bars compare-friend-bars">
          {metrics.map(([label,x,y]) => <button key={label} title={label + " · " + x + " vs " + y} aria-label={label + " · " + x + " vs " + y}>
            {[x!,y!].map((n,i) => <i key={i} className={n ? "filled" : ""} style={{height:100*n/Math.max(x!,y!,1)+"%"}}/>)}
          </button>)}
        </div>
        <div className="chart-axis friend-axis">{metrics.map(([label]) => <span key={label}>{label}</span>)}</div>
        <Figures items={[["Your time",timing(a)],["Their time",timing(b)],["Play gap",amount(Math.abs(a.plays-b.plays))]]}/>
      </section>
      <StatsCover label="Listening together" icon={<Users/>} title={"@" + row.name}
        text={playLabel(a.plays + b.plays) + " between you over the last 30 days."} image="/art/concert.jpg"/>
    </div>
    <SideBySide left="You" right={"@" + row.name} a={a} b={b}/>
  </>;
}

function FriendComparison({ rows, error, refresh }: ReturnType<typeof useComparisons>) {
  const { user, open, notify, navigate, library } = useStudio();
  const data = useMemo(() => statistics(library,{days:30,from:"",to:""}),[library]);
  const { people } = useFriends();
  const [selected, select] = useState("");
  const [busy, wait] = useState(false);
  const active = rows.filter(row => row.status === "active");
  const current = active.find(row => row.id === selected) ?? active[0];
  const available = people.friends.filter(name => !rows.some(c => c.name === name));
  async function act(action:"invite"|"accept"|"leave", row?:Comparison, username?:string) {
    wait(true);
    try {
      await api("comparisons",{action, id:row?.id,username});
      if (action === "accept") select(row!.id);
      refresh();
    } catch(e) { notify(message(e)); } finally {wait(false);}
  }
  return <>
    {current ? <>
      <div className="challengers">
        {active.map(row => <button key={row.id} aria-pressed={row===current} onClick={() => select(row.id)}><span className="avatar">{row.name[0]}</span>@{row.name}</button>)}
        <button className="stop-sharing" disabled={busy} onClick={() => act("leave",current)}>Stop sharing with @{current.name}</button>
      </div>
      <FriendResults key={current.id} row={current}/>
    </> : <div className="stat-overview">
      <ActivityChart data={data} compare title="Your last 30 days"/>
      <StatsCover label="Friends" icon={<Users/>} title="Compare your listening" image="/art/concert.jpg"
        text="See how your last 30 days of music stack up."
        action={<button className="secondary" onClick={() => !user ? open("account") : !people.friends.length ? navigate("chat") :
          document.getElementById("compare-invites")?.scrollIntoView({block:"nearest"})}>
          <Users/>{!user ? "Sign in to compare" : !people.friends.length ? "Add friends" : "View friends"}
        </button>}/>
    </div>}
    <section className="stat-card compare-friends" id="compare-invites">
      <h2><Users/>Compare with friends</h2>
      <p>Once you both agree, you’ll share rolling 30-day totals for plays, listening time, unique songs, active days, completions and skips. Song titles stay private. Either friend can stop sharing at any time.</p>
      {error && <p role="alert">{error} <button onClick={refresh}>Retry</button></p>}
      {rows.filter(row => row.status !== "active").map(row =>
        <div key={row.id} className="compact compare-invite">
          <b>@{row.name}</b>
          {row.status === "received" && <button disabled={busy} className="primary" onClick={() => act("accept",row)}><Check/>Accept comparison</button>}
          <button disabled={busy} onClick={() => act("leave",row)}>{row.status === "sent" ? "Cancel invite" : "Decline"}</button>
        </div>)}
      {user && (available.length ? <div className="compact">
          {available.map(name => <button key={name} disabled={busy} onClick={() => act("invite",undefined,name)}>Invite @{name}</button>)}
        </div> : !people.friends.length && <button className="secondary" onClick={() => navigate("chat")}>Add a friend in Chat</button>)}
    </section>

  </>;
}

export function Compare(props: ReturnType<typeof useComparisons>) {
  const [friends, choose] = useState(!!props.invites);
  return <section className="compare-page">
    <div className="compare-toggle">
      <button aria-pressed={!friends} onClick={() => choose(false)}><CalendarDays/>My periods</button>
      <button aria-pressed={friends} onClick={() => choose(true)}><Users/>Friends{props.invites ? " · " + props.invites : ""}</button>
    </div>
    {friends ? <FriendComparison {...props}/> : <PersonalComparison/>}
  </section>;
}
