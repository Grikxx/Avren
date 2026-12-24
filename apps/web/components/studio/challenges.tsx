import { useEffect, useMemo, useState } from "react";
import { Check, Crown, Disc3, Headphones, ListChecks, RefreshCw, Trophy, Users } from "lucide-react";
import { api, message } from "@/lib/api";
import { useStudio } from "@/lib/studio";
import { statistics } from "@/lib/statistics";
import { ActivityChart, Figures, StatsCover } from "./stats-overview";
import { useFriends } from "./social";
import { askConfirm } from "./app-dialog";

const goals = {
  songs: {label: "Unique songs", rule: "Each different song counts once.", Icon: Disc3},
  completed: {label: "Completed plays", rule: "Each play that reaches the end counts.", Icon: ListChecks},
  time: {label: "Listening time", rule: "Each second of playback counts.", Icon: Headphones},
};
type Metric = keyof typeof goals;
type Challenge = {id:string; name:string; metric:Metric; status:"received"|"sent"|"active"|"finished"; ends:number|null; mine:number|null; theirs:number|null};

export function useMatches<T extends Pick<Challenge,"id"|"name"|"status">>(path:"challenges"|"comparisons", show: boolean) {
  const { user, friendRevision } = useStudio();
  const [rows, set] = useState<T[]>([]);
  const [error, fail] = useState("");
  const [revision, refresh] = useState(0);
  const active = rows.some(c => c.status === "active");
  useEffect(() => {
    if (!user) return;
    const request = new AbortController();
    api<T[]>(path, undefined, request.signal)
      .then(data => {
        if (!request.signal.aborted) { set(data); fail(""); }
      })
      .catch(e => { if (!request.signal.aborted) fail(message(e)); });
    return () => request.abort();
  }, [path, user, friendRevision, revision, show]);
  useEffect(() => {
    if (!show || !active || path !== "challenges") return;
    const update = () => { if (!document.hidden) refresh(n => n + 1); };
    const interval = setInterval(update, 20000);
    document.addEventListener("visibilitychange",update);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange",update);
    };
  }, [path, show, active]);
  return { rows, error, refresh: () => refresh(n => n + 1), invites: rows.filter(c => c.status === "received").length };
}

export const useChallenges = (show:boolean) => useMatches<Challenge>("challenges",show);

function format(metric: Metric, value: number) {
  if (metric !== "time") return value.toLocaleString();
  const hours = Math.floor(value / 3600);
  const minutes = Math.floor(value / 60) % 60;
  return (hours ? hours + "h " : "") + (hours || minutes ? minutes + "m " : "") + value % 60 + "s";
}

function Scoreboard({ row }: {row: Challenge}) {
  const { name, metric, status, ends } = row;
  const you = row.mine ?? 0, them = row.theirs ?? 0;
  const over = status === "finished";
  const lead = you === them ? "Tied" : you > them ? (over ? "You won" : "You lead") : "@" + name + (over ? " won" : " leads");
  const share = you + them ? 100 * you / (you + them) : 50;
  return <>
    <div className="duel">
      <div><span>{you > them && <Crown/>} You</span><b>{format(metric,you)}</b></div>
      <span>vs</span>
      <div><span>{them > you && <Crown/>} @{name}</span><b>{format(metric,them)}</b></div>
    </div>
    <div className="duel-bar"><i style={{width:share + "%"}}/></div>
    <div className="duel-result">
      <b>{lead}{you !== them && " by " + format(metric, Math.abs(you-them))}</b>
      <time>{over ? "Ended " : "Ends "}{new Date(ends!).toLocaleString(undefined,{day:"numeric",month:"short",hour:"numeric",minute:"2-digit"})}</time>
    </div>
  </>;
}

export function Challenges({ rows, error, refresh }: ReturnType<typeof useChallenges>) {
  const { user, navigate, open, notify, incognito, library } = useStudio();
  const stats = useMemo(() => statistics(library,{days:7,from:"",to:""}), [library]);
  const [featured, feature] = useState("");
  const matches = rows.filter(c => c.ends);
  const match = matches.find(c => c.id===featured) ?? matches.find(c => c.status==="active") ?? matches[0];
  const { people } = useFriends();
  const [busy, wait] = useState(false);
  const [metric, choose] = useState<Metric>("songs");
  const [selected, select] = useState("");
  const free = people.friends.filter(name => !rows.some(c => c.name === name && c.status !== "finished"));
  const friend = free.includes(selected) ? selected : free[0];
  async function act(action: "accept" | "leave" | "invite", row?: Challenge) {
    if (row?.status === "active" && !(await askConfirm("Leave this challenge and remove the scoreboard for both of you?", { okLabel: "Leave" }))) return;
    wait(true);
    try {
      await api("challenges", action === "invite"
        ? {action, username:row?.name ?? friend, metric:row?.metric ?? metric} : {action, id:row?.id});
      refresh();
      if (action === "accept") feature(row!.id);
      if (action === "invite") notify("Challenge sent to @" + (row?.name ?? friend));
    } catch (e) { notify(message(e)); }
    finally { wait(false); }
  }
  return <section className="challenge-page">
    {matches.length > 0 && <div className="score-head">
      <div className="stat-period match-tabs">
        <button aria-pressed={!match || featured==="week"} onClick={() => feature("week")}>My week</button>
        {matches.map(c => <button key={c.id} aria-pressed={featured!=="week" && c===match} onClick={() => feature(c.id)}>@{c.name}</button>)}
      </div>
      <button title="Refresh scores" onClick={refresh}><RefreshCw/>Refresh scores</button>
    </div>}
    <div className="stat-overview">
      {match && featured !== "week" ? <section className="stat-card activity-chart match-score">
        <h2><Trophy/>{goals[match.metric].label}</h2>
        <p className="data-note">{goals[match.metric].rule}</p>
        <Scoreboard row={match}/>
        <Figures items={[
          ["Active",rows.filter(r => r.status==="active").length],
          ["Won",matches.filter(r => r.status==="finished" && r.mine!>r.theirs!).length],
          ["Tied",matches.filter(r => r.status==="finished" && r.mine===r.theirs).length],
          ["Finished",matches.filter(r => r.status==="finished").length],
        ]}/>
        <div className="compact">
          {match.status === "finished" && <button disabled={busy} className="primary" onClick={() => act("invite",match)}>Invite to rematch</button>}
          <button disabled={busy} onClick={() => act("leave",match)}>
            {match.status === "active" ? "Leave challenge" : "Clear result"}
          </button>
        </div>
      </section> : <ActivityChart data={stats} compare title="Your last 7 days"/>}
      <StatsCover label="Friend challenges" icon={<Trophy/>} image="/art/concert.jpg"
        title={match && featured !== "week" ? "You vs @" + match.name : "Challenge a friend"}
        text="Seven days, one goal. The week starts when your friend accepts. Only scores are shared."
        action={<button className="secondary" onClick={() => !user ? open("account") :
          !people.friends.length ? navigate("chat") : free.length ?
          document.getElementById("challenge-create")?.scrollIntoView({block:"nearest"}) : navigate("suggestions")}>
          <Trophy/>{!user ? "Sign in to compete" : !people.friends.length ? "Add friends" : free.length ? "Pick a goal" : "Find music"}
        </button>}/>
    </div>
    {user && <>
      {incognito && <button className="history-paused" onClick={() => open("settings")}>History is paused. Private plays won’t count.</button>}
      {error && <p role="alert">{error} <button onClick={refresh}>Retry</button></p>}
      {rows.some(row => !row.ends) && <>
        <h2>Invitations</h2>
        <div className="duel-grid">
          {rows.filter(row => !row.ends).map(row => {
            const { label, Icon } = goals[row.metric];
            return <article className="stat-card" key={row.id}>
              <h3><Icon/>{label}</h3>
              <p>{row.status === "received"
                ? "@" + row.name + " challenged you to a week of listening."
                : "Waiting for @" + row.name + " to accept."} {goals[row.metric].rule}</p>
              <div className="compact">
                {row.status === "received" && <button disabled={busy} className="primary" onClick={() => act("accept",row)}><Check/>Accept challenge</button>}
                <button disabled={busy} onClick={() => act("leave",row)}>
                  {row.status==="sent" ? "Cancel invite" : "Decline"}
                </button>
              </div>
            </article>;
          })}
        </div>
      </>}
    </>}
    <div className="stats-pair challenge-pair">
      <section className="stat-card challenge-create" id="challenge-create">
        <h2>Choose a goal</h2>
        <div className="challengers" role="group" aria-label="Choose a friend">
          {free.map(name => <button aria-pressed={friend === name} key={name} onClick={() => select(name)}>
            <span className="avatar">{name[0]}</span>@{name}
          </button>)}
        </div>
        <div className="challenge-goals" role="group" aria-label="Challenge goal">
          {(Object.keys(goals) as Metric[]).map(key => {
            const {label, rule, Icon} = goals[key];
            return <button key={key} aria-pressed={metric === key} onClick={() => choose(key)}>
              <Icon/><span><b>{label}</b><small>{rule}</small></span>{metric === key && <Check/>}
            </button>;
          })}
        </div>
        {friend ? <button className="primary" disabled={busy} onClick={() => act("invite")}><Trophy/>Invite @{friend}</button>
         : user && <button className="secondary" onClick={() => navigate("chat")}><Users/>Add a friend in Chat</button>}
      </section>
      <section className="stat-card challenge-baseline">
        <h2>Your weekly stats</h2>
        <p className="data-note">See how you did over the last seven days. Each new challenge starts at zero.</p>
        {Object.entries(goals).map(([key,{Icon,label}]) =>
          <div key={key} className={key===metric ? "chosen" : ""}><Icon/>{label}
            <b>{key==="songs" ? stats.songCount : key==="completed" ? stats.completed :
              stats.current.timed ? format("time",Math.round(stats.current.seconds)) : "—"}</b>
          </div>)}
      </section>
    </div>
      <p className="data-note">Scores update from saved listening history. Clearing plays can change your score. Leaving a challenge or removing a friend clears the match for both of you.</p>
  </section>;
}
