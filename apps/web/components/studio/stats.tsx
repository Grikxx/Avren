import { useMemo, useState } from "react";
import {
  Activity, CalendarDays, ChartNoAxesColumn,
  Clock3, GalleryVerticalEnd, Flame, Headphones, History, LibraryBig, ListPlus, Pause,
  Play, Radio, Sparkles, Users, Waves, Trophy, ArrowLeftRight,
} from "lucide-react";
import { useStudio } from "@/lib/studio";
import { localDay } from "@/lib/listening";
import {
  statistics, libraryStats, weekdays, hourName,
  type Statistics,
} from "@/lib/statistics";
import { Artwork, CoverImage } from "./artwork";
import { SongInfo } from "./artists";
import { ListeningRecap } from "./listening-recap";
import { ContinuousList } from "./list-tools";
import { Challenges, useChallenges } from "./challenges";
import { ActivityChart, Favorite, Figures, amount, timing, duration, describe, dateLabel, playLabel, percent } from "./stats-overview";
import { Compare, useComparisons } from "./compare";

const periods = [[1, "Today"], [7, "7 days"], [30, "30 days"], [365, "1 year"], [0, "All time"], [-1, "Custom"]] as const;
const views = ["Songs", "Artists", "Albums", "Collaborations", "Genres", "Moods", "Hours", "Days", "Weekdays", "Months"] as const;

function Rankings({ data }: {data: Statistics}) {
  const { music, library, navigate, update, viewArtist } = useStudio();
  const [view, choose] = useState<typeof views[number]>("Songs");
  const [byTime, sort] = useState(false);
  const [expanded, expand] = useState(false);
  const metric = byTime ? "seconds" : "count";
  const sorted = useMemo(() => byTime
    ? data.rankings[view].filter(row => row.timed).sort((a,b) => b.seconds - a.seconds)
    : data.rankings[view], [byTime, data, view]);
  const rows = expanded ? sorted : sorted.slice(0, 6);
  const list = useMemo(() => (view === "Songs" ? sorted : data.rankings.Songs).map(r => r.track!), [data, sorted, view]);
  async function save() {
    const id = "list-" + Date.now();
    const name = "Replay · " + data.from + " – " + data.to;
    if (await update({ ...library, playlists: [{ id, name, tracks: list }, ...library.playlists] })) navigate(id);
  }
  const current = music.state.track.id;
  const top = sorted[0]?.[metric] || 1;
  return <section className="stat-card top-charts">
    <header>
      <h2>Top charts</h2>
      <div className="rank-sort">
        <button aria-pressed={!byTime} onClick={() => sort(false)}>Plays</button>
        <button aria-pressed={byTime} disabled={!data.current.timed} onClick={() => sort(true)}>Time</button>
      </div>
    </header>
    <div className="rank-views" role="group" aria-label="Rank by">
      {views.map(key => <button key={key} aria-pressed={view === key} onClick={() => {
        choose(key); expand(false);
      }}>{key}</button>)}
    </div>
    {(view === "Genres" || view === "Moods") && (
      <p className="data-note">Tags and release titles matched {view === "Genres" ? data.genresKnown : data.moodsKnown} of {data.current.count} plays. A song can have multiple labels.</p>
    )}
    <div className="stat-rankings" data-list-scroll key={view + metric}>
      <ContinuousList items={rows} height={60}>{(row, i) => {
        const { track, artist } = row;
        const label = view === "Days" ? dateLabel(row.id, true) : row.label;
        const active = track?.id === current;
        return <div className="stat-line" key={row.id}>
          <span>{i + 1}</span>
          {view === "Songs" && track ? (
            <SongInfo track={track} active={active}
              onClick={() => active ? music.toggle() : music.play(track, list, false, false)}>
              <span className="thumbnail">
                <Artwork track={track}/>
                {active && music.state.playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}
              </span>
            </SongInfo>
          ) : artist ? (
            <button className="rank-item" onClick={() => viewArtist(artist.name, artist.id)}>
              <CoverImage url={artist.coverUrl}/><b>{artist.name}</b>
            </button>
          ) : view === "Albums" && track ? (
            <button className="rank-item" disabled={!row.album} onClick={() => navigate("album-" + row.album)}>
              <Artwork track={track}/><span className="labels"><b>{label}</b><small>{row.subtitle}</small></span>
            </button>
          ) : <span className="rank-item">{view === "Hours" ? <Clock3/> : ["Days","Months","Weekdays"].includes(view) ? <CalendarDays/> : <Waves/>}<b>{label}</b></span>}
          <span className="stat-meter"><i style={{width: 100 * row[metric] / top + "%"}}/></span>
          <span className="rank-values" title={describe(row)}>
            <b>{byTime ? timing(row) : amount(row.count)}</b>
            <small>{byTime ? playLabel(row.count) : timing(row)}</small>
          </span>
        </div>;
      }}</ContinuousList>
      {!rows.length && <p>No {view.toLowerCase()} with matching data in this period.</p>}
    </div>
    {sorted.length > 6 && <button className="all-ranks" onClick={() => expand(!expanded)}>
      {expanded ? "Show top 6" : "View all " + amount(sorted.length)}
    </button>}
    <div className="rank-actions">
      <button className="primary" disabled={!list.length} onClick={() => music.play(list[0]!, list, false, false)}><Play fill="currentColor"/>Replay top songs</button>
      <button className="secondary" disabled={!list.length} onClick={save} title="Save as playlist"><ListPlus/><span>Save as playlist</span></button>
    </div>
  </section>;
}

function Rhythm({ data }: {data: Statistics}) {
  const [selected, select] = useState("");
  const peak = Math.max(1, ...data.heatmap.flat().map(t => t.count));
  const { Hours, Weekdays, Days } = data.rankings;
  return <section className="stat-card rhythm">
    <h2>Listening patterns</h2>
    <p>{selected || "Plays by day and hour · Local time"}</p>
    <div className="heatmap" onPointerLeave={() => select("")} onBlur={() => select("")}>
      {data.heatmap.map((row, d) => <div key={d}>
        <span>{weekdays[d]}</span>
        {row.map((cell, hour) => {
          const text = weekdays[d] + " · " + hourName(hour) + " · " + describe(cell);
          return <button key={hour} aria-label={text} tabIndex={cell.count ? 0 : -1}
            onClick={() => select(text)} onFocus={() => select(text)} onPointerEnter={() => select(text)}
            style={cell.count ? { background: "color-mix(in srgb, var(--accent) " + (25 + 75 * Math.sqrt(cell.count / peak)) + "%,var(--bar))" } : {}}/>;
        })}
      </div>)}
      <div className="heat-axis"><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></div>
    </div>
    <Figures items={[
      ["Peak hour", Hours[0]?.label], ["Top weekday", Weekdays[0]?.label], ["Weekend", percent(data.weekend, data.current.count)],
    ]}/>
    <div className="stat-best"><Flame/><div><b>{playLabel(Days[0]!.count)}</b><p>Biggest day · {dateLabel(Days[0]!.label,true)}</p></div></div>
    <Figures items={[
      ["End streak", data.streak + "d"], ["Best streak", data.bestStreak + "d"], ["Active days", percent(data.activeDays,data.span)],
    ]}/>
  </section>;
}

function Habits({ data }: {data: Statistics}) {
  const { current, completed, skipped, unfinished, sessions } = data;
  const { count, timed, seconds } = current;
  const opened = data.rankings.Sources.reduce((sum,r) => sum + r.count, 0);
  const outcomes = [
    ["Completed", completed, "var(--accent)"],
    ["Early skips", skipped, "#f2ae60"],
    ["Other plays", unfinished, "var(--muted)"],
  ] as const;
  return <>
    <div className="stats-pair">
      <section className="stat-card">
        <h2><Activity/>Play outcomes</h2>
        <div className="outcome-bar" aria-hidden="true">
          {outcomes.map(([key,n,color]) => n ? <i key={key} style={{flex:n, background:color}}/> : null)}
        </div>
        {outcomes.map(([key,n,color]) => <div className="outcome-row" key={key}>
          <i style={{background:color}}/>{key}<b>{amount(n)}</b><span>{percent(n,count)}</span>
        </div>)}
        <Figures items={[
          ["Plays / day", amount(count / data.span)], ["Per active day", amount(count/data.activeDays)], ["Plays / song", amount(count / data.songCount)],
          ["Avg. listen", timed ? duration(seconds / timed) : "—"], ["Median listen", timed ? duration(data.median) : "—"], ["Longest listen", data.longestPlay ? duration(data.longestPlay.seconds!) : "—"],
        ]}/>
      </section>
      <section className="stat-card">
        <h2><Sparkles/>Discovery & replays</h2>
        <div className="discovery-ring">
          <div style={{background: "conic-gradient(var(--accent) " + data.discoveries * 100 / count + "%,var(--lift) 0)"}}>
            <b>{percent(data.discoveries, count)}</b>
          </div>
          <div><strong>{amount(data.discoveries)} first plays</strong><p>{amount(data.replays)} return visits</p></div>
        </div>
        <Figures items={[
          ["Played once", amount(data.oneOffs)], ["Back-to-back", amount(data.repeated)], ["Longest run", amount(data.longestRun)],
          ["Liked plays", percent(data.favorites,count)], ["Followed artists", percent(data.followedPlays,count)], ["Collaborations", percent(data.collaborations,count)],
        ]}/>
      </section>
      <section className="stat-card">
        <h2><Clock3/>Sessions</h2>
        <Figures items={[
          ["Sessions", amount(sessions)], ["Avg. plays", amount(count/sessions)], ["Most plays", amount(data.longestSession)],
          ["Total time", timing(current)], ["Time / session", timed === count ? duration(seconds/sessions) : "—"], ["Longest session", timed === count ? duration(data.longestSessionTime) : "—"],
        ]}/>
        <p className="data-note">A new session starts after a 30-minute gap.</p>
        {[data.firstPlay!, data.lastPlay!].map((t,i) => <div key={i} className="stat-moment">
          <span>{i ? "Last" : "First"} play</span><b>{t.title}</b><time>{new Date(t.at).toLocaleString(undefined,{month:"short",day:"numeric",hour:"numeric",minute:"2-digit"})}</time>
        </div>)}
      </section>
      <section className="stat-card">
        <h2><Radio/>Where plays started</h2>
        {data.rankings.Sources.map(row => <div className="source-row" key={row.id}>
          {row.label}<b>{playLabel(row.count)}</b><span className="stat-meter"><i style={{width:100 * row.count / opened + "%"}}/></span>
        </div>)}
        <div className="stat-best"><Users/><div><b>{opened ? playLabel(data.jam) : "—"}</b><p>Started in a Jam</p></div></div>
        {opened < count && <p className="data-note">{playLabel(count - opened)} predate source tracking.</p>}
      </section>
    </div>
  </>;
}

export function Stats() {
  const { library, incognito, open, navigate, downloads } = useStudio();
  const [tab, selectTab] = useState("overview");
  const contests = useChallenges(tab === "challenges");
  const comparisons = useComparisons(tab === "compare");
  const [period, change] = useState({days: 30, from: "", to: ""});
  const [recap, setRecap] = useState<Statistics>();
  const today = localDay(Date.now());
  const data = useMemo(() => statistics(library, period, new Date(today + "T23:59:59.999").getTime()), [library, period, today]);
  const saved = useMemo(() => libraryStats(library), [library]);
  const { days, from, to } = period;
  const invalid = days < 0 && from && to && from > to;
  const count = data.current.count;
  const downloaded = downloads.items.filter(i => i.pinned).length;
  return <div className="listening-stats">
    <header className="stats-header">
      <h1>Listening stats</h1>
      <div>
        <button className="recap-launch" onClick={() => setRecap(data)} disabled={!!invalid}
          aria-label="Listening recap" title="Listening recap" aria-haspopup="dialog">
          <GalleryVerticalEnd/><span>Recap</span>
        </button>
      </div>
    </header>
    {recap && <ListeningRecap data={recap} close={() => setRecap(undefined)}
      allTime={library.listens?.length ? () => setRecap(statistics(library, {days:0, from:"", to:""})) : undefined}/>}
    <div className="stats-switch">
      <button aria-pressed={tab==="overview"} onClick={() => selectTab("overview")}><ChartNoAxesColumn/>Overview</button>
      <button aria-pressed={tab==="compare"} onClick={() => selectTab("compare")}><ArrowLeftRight/>Compare{!!comparisons.invites && <i>{comparisons.invites}</i>}</button>
      <button aria-pressed={tab==="challenges"} onClick={() => selectTab("challenges")}><Trophy/>Challenges{!!contests.invites && <i>{contests.invites}</i>}</button>
      <button className="stats-history" onClick={() => navigate("history")} title="Open history"><History/><span>History</span></button>
    </div>
    {tab === "compare" ? <Compare {...comparisons}/> : tab === "challenges" ? <Challenges {...contests}/> : <>
    <div className="stat-period" role="group" aria-label="Listening period">
      {periods.map(([d, name]) => <button key={d} aria-pressed={days === d} onClick={() => change({...period, days:d})}>{name}</button>)}
    </div>
    {days < 0 && <div className="stat-dates">
      <label>From<input aria-label="Start date" type="date" max={to || today} value={from} onChange={e => change({...period,from:e.target.value})}/></label>
      <label>To<input aria-label="End date" type="date" min={from} max={today} value={to} onChange={e => change({...period,to:e.target.value})}/></label>
    </div>}
    {incognito && <button className="history-paused" onClick={() => open("settings")}>Listening history is paused · Open settings</button>}
    {invalid ? <p role="alert">Choose an end date on or after the start date.</p> : count ? <>
      <div className="stat-overview">
        <ActivityChart key={data.from + data.to} data={data} compare={days !== 0}/>
        <Favorite data={data}/>
      </div>
      {data.current.timed < count && <p className="data-note">Listening time covers {amount(data.current.timed)} of {playLabel(count)}. Older plays have no recorded duration.</p>}
      <div className="stats-pair">
        <Rankings data={data} key={data.from + data.to}/>
        <Rhythm data={data}/>
      </div>
      <Habits data={data}/>
    </> : (
      <section className="stats-empty stat-card">
        <Headphones/><h2>No plays in this period</h2>
        <p>{incognito ? "Turn history back on to record new plays." : "Play music to see your charts, listening patterns and streaks."}</p>
        <button className="primary" onClick={() => incognito ? open("settings") : library.listens?.length ? change({...period,days:0}) : navigate("suggestions")}>
          {incognito ? "Open settings" : library.listens?.length ? "See all time" : "Explore suggestions"}
        </button>
      </section>
    )}
    <section className="stat-card library-stats">
      <h2><LibraryBig/>Library snapshot</h2>
      <p className="data-note">Current library across all dates · {duration(saved.seconds)} of known track lengths</p>
      <Figures items={[
        ["Saved tracks", saved.tracks], ["Never played", saved.unplayed], ["Likes", saved.liked], ["Following", saved.followed],
        ["Playlists", saved.playlist], ["Pinned", saved.pinned], ["Albums", saved.album], ["Singles", saved.single],
        ["EPs", saved.ep], ["Podcasts", saved.podcast], ["Hidden songs", saved.hidden], ["Downloads", downloaded],
      ]}/>
    </section>
    <p className="data-note">Charts use recorded online plays on this account. Private listening and local files are excluded. Each credited artist gets one play. Times are measured during playback, excluding pauses and seeks.</p>
    </>}
  </div>;
}
