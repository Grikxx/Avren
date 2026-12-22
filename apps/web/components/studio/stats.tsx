import { useMemo, useState } from "react";
import {
  CalendarDays, ChartNoAxesColumn, Clock3, Download, Headphones,
  ListPlus, Pause, Play, UserRound,
} from "lucide-react";
import { type ArtistProfile, type Library, type Track } from "@/lib/catalog";
import { songArtists } from "@/lib/credits";
import { localDay, ranked, topSongs } from "@/lib/listening";
import { useStudio } from "@/lib/studio";
import { Artwork } from "./artwork";
import { SongInfo } from "./artists";
import { exportJSON } from "./extras";
import { ContinuousList } from "./list-tools";

const views = ["Artists", "Songs", "Days", "Hours"] as const;
type View = (typeof views)[number];
type Rank = {
  id: string;
  label: string;
  count: number;
  track?: Track;
  artist?: ArtistProfile;
};

function summarize(library: Library, days: number, from: string, to: string) {
  const today = new Date();
  const cutoff = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days + 1).getTime();
  const events = (library.listens ?? []).filter((e) =>
    days ? e.at >= cutoff : (!from || localDay(e.at) >= from) && (!to || localDay(e.at) <= to),
  );
  const songs = topSongs(events, library);
  const list = songs.map((s) => s.track);
  const profiles = new Map(library.artistProfiles?.map((p) => [p.name, p]));
  const totals = new Map<string, number>();
  for (const { track, count } of songs) {
    for (const { name, id } of songArtists(track)) {
      const known = profiles.get(name);
      profiles.set(name, { name, id: known?.id ?? id, coverUrl: known?.coverUrl ?? track.coverUrl });
      totals.set(name, (totals.get(name) ?? 0) + count);
    }
  }
  const artists = Array.from(totals).sort((a, b) => b[1] - a[1]);
  const dates = ranked(events.map((e) => localDay(e.at)));
  const hours = ranked(events.map((e) => String(new Date(e.at).getHours()).padStart(2, "0") + ":00"));
  const counts = new Map(hours);
  const distribution = Array.from({ length: 24 }, (_, hour) => {
    const label = String(hour).padStart(2, "0") + ":00";
    return { label, count: counts.get(label) ?? 0 };
  });
  return { plays: events.length, artists, songs, dates, hours, distribution, profiles, list };
}

export function Stats() {
  const { library, music, open, update, navigate, viewArtist, incognito } = useStudio();
  const [days, range] = useState(30);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [view, choose] = useState<View>("Artists");
  const stats = useMemo(() => summarize(library, days, from, to), [library, days, from, to]);
  const { plays, artists, songs, dates, hours, distribution, list } = stats;
  const rows = useMemo<Rank[]>(() => {
    if (view === "Songs") return stats.songs.map(({ track, count }) =>
      ({ id: track.id, label: track.title, track, count }));
    if (view === "Artists") return stats.artists.map(([name, count]) =>
      ({ id: name, label: name, count, artist: stats.profiles.get(name) }));
    const data = view === "Days" ? stats.dates : stats.hours;
    return data.map(([id, count]) => ({ id, count, label: view === "Days"
      ? new Date(id + "T12:00:00").toLocaleDateString(undefined, { dateStyle: "medium" })
      : id }));
  }, [stats, view]);
  const label = days ? days + " days" : from || to
    ? [from || "Start", to || "Today"].join(" – ") : "All plays";
  async function save() {
    const id = "list-" + Date.now();
    if (await update({
      ...library,
      playlists: [{ id, name: "Replay · " + label, tracks: list }, ...library.playlists],
    })) navigate(id);
  }
  const current = music.state.track.id;
  const KeyIcon = view === "Days" ? CalendarDays : Clock3;
  return (
    <section className="listening-stats">
      <h2><ChartNoAxesColumn />Listening stats</h2>
      <div className="stat-period" role="group" aria-label="Listening period">
        {[7, 30, 365, 0].map((d) => (
          <button aria-pressed={d === days} key={d} onClick={() => range(d)}>
            {d ? d + " days" : "Custom"}
          </button>
        ))}
      </div>
      {!days && (
        <div className="stat-dates">
          <label>From<input aria-label="Start date" type="date" max={to} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To<input aria-label="End date" type="date" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      {plays ? (
        <>
          <div className="stat-summary">
            <div className="stat-total">
              <b>{plays.toLocaleString()}</b>
              {plays === 1 ? "Recorded play" : "Recorded plays"}
            </div>
            <figure className="stat-graph" aria-label="Plays by hour of the day">
              <div>
                {distribution.map(({ label, count }, i) => (
                  <i
                    key={label}
                    title={label + " · " + count + (count === 1 ? " play" : " plays")}
                    className={count ? "has-plays" : undefined}
                    style={{ height: (100 * count) / hours[0]![1] + "%", animationDelay: i * 14 + "ms" }}
                  />
                ))}
              </div>
              <figcaption><span>00</span><span>06</span><span>12</span><span>18</span><span>23</span></figcaption>
            </figure>
            <dl>
              <div><dt>Artists</dt><dd>{artists.length.toLocaleString()}</dd></div>
              <div><dt>Songs</dt><dd>{songs.length.toLocaleString()}</dd></div>
              <div><dt>Active days</dt><dd>{dates.length.toLocaleString()}</dd></div>
            </dl>
          </div>
          <div className="stat-views" role="group" aria-label="Rank by">
            {views.map((item) => (
              <button key={item} aria-pressed={view === item} onClick={() => choose(item)}>{item}</button>
            ))}
          </div>
          <div className="stat-rankings" data-list-scroll key={view + label}>
            <ContinuousList items={rows} height={58}>{(row, i) => {
              const { track, artist, count } = row;
              return (
                <div className="stat-line" key={row.id}>
                  <span className="rank-no">{i + 1}</span>
                  {track ? (
                    <SongInfo track={track} active={current === track.id} onClick={() =>
                      current === track.id ? music.toggle() : music.play(track, list, false, false)}>
                      <span className="thumbnail">
                        <Artwork track={track} />
                        {current === track.id && music.state.playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
                      </span>
                    </SongInfo>
                  ) : artist ? (
                    <button className="stat-artist" onClick={() => viewArtist(artist.name, artist.id)}>
                      {artist.coverUrl ? <img draggable={false} src={artist.coverUrl} alt="" loading="lazy"/> : <UserRound />}
                      <b>{artist.name}</b>
                    </button>
                  ) : (
                    <span className="stat-label"><KeyIcon />{row.label}</span>
                  )}
                  <span className="stat-meter" aria-hidden="true"><i style={{ width: (100 * count) / rows[0]!.count + "%" }} /></span>
                  <b title={count + (count === 1 ? " play" : " plays")}>{count.toLocaleString()}</b>
                </div>
              );
            }}</ContinuousList>
          </div>
          <div className="stat-actions">
            <button className="primary" onClick={() => { music.play(list[0]!, list, false, false); open(""); }}>
              <Play fill="currentColor" />Replay top songs
            </button>
            <button className="secondary" title="Save as playlist" onClick={save}><ListPlus /><span>Save as playlist</span></button>
            <button className="secondary" title="Export stats" onClick={() =>
              exportJSON("Avren-listening", { period: label, artists, songs, dates, hours })}>
              <Download />
            </button>
          </div>
        </>
      ) : (
        <div className="stats-empty">
          <Headphones />
          <h3>{incognito ? "Listening history is paused" : "No plays in this period"}</h3>
          <p>{incognito ? "Turn history back on in Settings to record new plays." : "Choose a different date range or play some music to see your rankings here."}</p>
          <button className="secondary" onClick={() => incognito ? open("settings") : navigate("search")}>
            {incognito ? "Open settings" : "Find music"}
          </button>
        </div>
      )}
    </section>
  );
}
