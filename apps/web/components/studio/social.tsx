import { CoverImage } from "./artwork";
import { useEffect, useState } from "react";
import {
  AudioLines,
  Check,
  Copy,
  Link2,
  MessageCircle,
  Play,
  Share2,
  UserPlus,
  X,
} from "lucide-react";
import { api, message, type Friends, type SharedMusic } from "@/lib/api";
import origins from "@/lib/origins.json";
import { useStudio } from "@/lib/studio";
import { isLocal } from "@/lib/local-audio";
import { DownloadButton } from "./downloads";
import { playlistArtwork } from "@/lib/playlist-art";
import { SongList } from "./browse";


const empty: Friends = { friends: [], received: [], sent: [] };
export function useFriends() {
  const { user, friendRevision, notify } = useStudio();
  const [people, set] = useState(empty);
  useEffect(() => {
    if (!user) return;
    const abort = new AbortController();
    api<Friends>("friends", undefined, abort.signal)
      .then(set)
      .catch((e) => {
        if (!abort.signal.aborted) notify(message(e));
      });
    return () => abort.abort();
  }, [user, friendRevision, notify]);
  async function change(
    action: "request" | "cancel" | "accept" | "decline" | "remove",
    username: string,
  ) {
    try {
      set(await api<Friends>("friends", { action, username }));
      return true;
    } catch (e) {
      notify(message(e));
      return false;
    }
  }
  return { people, change };
}
export function FriendTools({ people, change }: ReturnType<typeof useFriends>) {
  const [adding, toggle] = useState(false);
  const [term, edit] = useState("");
  const [result, show] = useState("");
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const known = [
    ...people.friends,
    ...people.received,
    ...people.sent,
  ].includes(result);
  return (
    <>
      <button
        className="action"
        aria-expanded={adding}
        onClick={() => toggle(!adding)}
      >
        <UserPlus /> Add friend
      </button>
      {adding && (
        <form
          className="friend-search"
          onSubmit={async (e) => {
            e.preventDefault();
            const name = term.trim().replace(/^@/, "");
            wait(true);
            fail("");
            show("");
            try {
              show(
                (
                  await api<{ name: string }>(
                    "friends/search?name=" + encodeURIComponent(name),
                  )
                ).name,
              );
            } catch (e) {
              fail(message(e));
            } finally {
              wait(false);
            }
          }}
        >
          <input
            className="field"
            aria-label="Friend username"
            placeholder="Exact username"
            required
            pattern="@?[a-zA-Z0-9_]{3,24}"
            disabled={pending}
            value={term}
            onChange={(e) => {
              show("");
              fail("");
              edit(e.target.value);
            }}
          />
          <button className="secondary" disabled={pending}>
            Find friend
          </button>
          {error && <p role="alert">{error}</p>}
          {result && (
            <div className="friend-line">
              @{result}
              {known ? (
                <small>
                  {people.friends.includes(result)
                    ? "Friends"
                    : "Request pending"}
                </small>
              ) : (
                <button
                  type="button"
                  className="text-btn"
                  onClick={async () => {
                    if (await change("request", result)) {
                      edit("");
                      show("");
                      toggle(false);
                    }
                  }}
                >
                  Send request
                </button>
              )}
            </div>
          )}
        </form>
      )}
      {!!people.received.length && <h4>Friend requests</h4>}
      {people.received.map((name) => (
        <div key={name} className="friend-line">
          <b>@{name}</b>
          <button
            title={"Accept " + name}
            onClick={() => change("accept", name)}
          >
            <Check size={18} />
          </button>
          <button
            title={"Decline " + name}
            onClick={() => change("decline", name)}
          >
            <X size={18} />
          </button>
        </div>
      ))}
      {!!people.sent.length && <h4>Sent requests</h4>}
      {people.sent.map((name) => (
        <div key={name} className="friend-line">
          <b>@{name}</b>
          <button className="text-btn" onClick={() => change("cancel", name)}>
            Cancel
          </button>
        </div>
      ))}
    </>
  );
}

export function JamButton() {
  const { music, open, user } = useStudio();
  const { session, invitations } = music.jam;
  return (
    <button
      className={
        "jam-button " + (session || invitations.length ? "active" : "")
      }
      onClick={() => open(user ? "jam" : "account")}
    >
      <AudioLines size={18} />
      {session
        ? "In a Jam"
        : invitations.length
          ? "Jam invites · " + invitations.length
          : "Jam with friends"}
    </button>
  );
}
export function JamPanel() {
  const { music, user, navigate, open, toast } = useStudio();
  const { people } = useFriends();
  const { session, invitations } = music.jam;
  const host = session?.host === user?.name;
  const online = !!music.state.track.id && !isLocal(music.state.track);
  return (
    <div className="stack">
      <h2>Avren Jam</h2>
      {music.state.station && <b className="accent">{music.state.station.name} station</b>}
      {toast && <p role="status">{toast}</p>}
      {session ? (
        <>
          <div className="jam-live">
            <AudioLines />
            <div>
              <b>{host ? "You’re hosting" : "Hosted by @" + session.host}</b>
              <p>
                {[session.host, ...session.guests]
                  .map((n) => "@" + n)
                  .join(" · ")}
              </p>
            </div>
          </div>
          <p>
            Everyone can play, pause, skip and edit the queue. Volume stays on
            each device.
          </p>
          <button className="primary" onClick={() => open("queue")}>
            Open shared queue
          </button>
          {host && (
            <>
              <h4>Invite friends</h4>
              {!people.friends.length && (
                <button className="action" onClick={() => navigate("chat")}>
                  <UserPlus /> Add a friend in Chat
                </button>
              )}
              {people.friends.map((name) => {
                const status = session.guests.includes(name)
                  ? "Listening"
                  : session.invited.includes(name)
                    ? "Invited"
                    : "";
                return (
                  <button
                    key={name}
                    className="action"
                    disabled={!!status}
                    onClick={() => music.jamAction("invite", name)}
                  >
                    <span className="avatar">{name[0]}</span>@{name}
                    <span className="friend-status">{status || "Invite"}</span>
                  </button>
                );
              })}
            </>
          )}
          <button
            className="secondary"
            onClick={() => music.jamAction("leave")}
          >
            {host ? "End Jam" : "Leave Jam"}
          </button>
        </>
      ) : (
        <>
          {invitations.map((name) => (
            <div className="stack" key={name}>
              <b>@{name} invited you to listen together</b>
              <div className="compact">
                <button
                  disabled={music.remote}
                  onClick={() => music.jamAction("join", name)}
                >
                  Join Jam
                </button>
                <button onClick={() => music.jamAction("decline", name)}>
                  Decline
                </button>
              </div>
            </div>
          ))}
          <p>
            Start with your current queue. Friends you invite can listen and
            control playback together.
          </p>
          {!music.live.devices.length ? (
            <p role="status">Waiting for a live connection…</p>
          ) : music.remote ? (
            <button className="secondary" onClick={() => open("devices")}>
              Move playback here first
            </button>
          ) : online ? (
            <button
              className="primary"
              onClick={() => music.jamAction("start")}
            >
              Start a Jam
            </button>
          ) : (
            <button className="primary" onClick={() => navigate("search")}>
              Choose an online song first
            </button>
          )}
        </>
      )}
    </div>
  );
}

export function ShareButton({ item }: { item: SharedMusic }) {
  const { shareOptions } = useStudio();
  if (!item.tracks.length || isLocal(item.tracks[0]!)) return null;
  return (
    <button title={"Share " + item.kind} onClick={() => shareOptions(item)}>
      <Share2 size={18} />
    </button>
  );
}

export function ExternalShare({ url, title }: { url: string; title: string }) {
  if (typeof navigator === "undefined") return null;
  if (
    navigator.userAgent.includes("AvrenLocal/") &&
    navigator.userAgent.includes("Android")
  )
    return (
      <a
        className="action"
        href={"/__avren/share?url=" + encodeURIComponent(url)}
      >
        <Share2 /> Share link
      </a>
    );
  if (typeof navigator.share !== "function") return null;
  return (
    <button
      className="action"
      onClick={() => navigator.share({ url, title }).catch(() => {})}
    >
      <Share2 /> Share link
    </button>
  );
}

function shareArtwork(item: SharedMusic) {
  return item.cover ?? (item.kind === "playlist" ? playlistArtwork(item.title) : item.tracks[0]?.coverUrl);
}

export function SharePanel() {
  const { user, shareItem: item, share, open } = useStudio();
  const [url, set] = useState("");
  const [pending, wait] = useState(false);
  const [status, report] = useState("");
  if (!item) return null;
  async function create() {
    wait(true);
    try {
      const { id } = await api<{ id: string }>("shares", item);
      const base = navigator.userAgent.includes("AvrenLocal/") ? origins.web : location.origin;
      set(base + "/#share-" + id);
    } catch (e) {
      report(message(e));
    } finally {
      wait(false);
    }
  }
  return (
    <div className="stack">
      <h2>Share {item.kind}</h2>
      <div className="track-info">
        <CoverImage className="now-art" url={shareArtwork(item)}/>
        <span className="labels">
          <b>{item.title}</b>
          <small>{item.tracks.length} songs</small>
        </span>
      </div>
      {user ? (
        <>
          <button className="action" onClick={() => share(item)}>
            <MessageCircle /> Send to a friend
          </button>
          <p>
            Anyone with this link can sign in to open the track list for seven days.
          </p>
          {url ? (
            <>
              <input
                className="field"
                readOnly
                aria-label="Share link"
                value={url}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                className="action"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(url);
                    report("Link copied");
                  } catch {
                    report("Select and copy the link above.");
                  }
                }}
              >
                <Copy /> Copy link
              </button>
              <ExternalShare url={url} title={item.title} />
            </>
          ) : (
            <button className="action" disabled={pending} onClick={create}>
              <Link2 /> Create link
            </button>
          )}
          {status && <p role="status">{status}</p>}
        </>
      ) : (
        <button className="primary" onClick={() => open("account")}>
          Sign in to share
        </button>
      )}
    </div>
  );
}

export function SharedPage() {
  const { page, music, library, update, navigate, ready, viewArtist } = useStudio();
  const [item, set] = useState<SharedMusic>();
  const [error, fail] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    api<SharedMusic>(
      "shares/" + encodeURIComponent(page.slice(6)),
      undefined,
      abort.signal,
    )
      .then(set)
      .catch((e) => {
        if (!abort.signal.aborted) fail(message(e));
      });
    return () => abort.abort();
  }, [page]);
  if (!item) return <p role="status">{error || "Opening shared music…"}</p>;
  const list = item.tracks;
  return (
    <>
      <div className="collection-head">
        <CoverImage url={shareArtwork(item)} size={1080}/>
        <div>
          <small>
            Shared {item.kind==="ep"?"EP":item.kind} · {list.length} {item.kind==="podcast"?"episodes":"songs"}
          </small>
          <h1>{item.title}</h1>
          <div className="collection-actions">
            <button
              className="primary"
              onClick={() => music.play(list[0]!, list, false, false)}
            >
              <Play /> Play all
            </button>
            <button
              className="secondary"
              disabled={!ready}
              onClick={async () => {
                const id = "list-" + Date.now();
                const copy = {
                  id,
                  name: item.title.slice(0, 50),
                  tracks: list, cover: item.cover,
                  source: item.kind === "album" || item.kind === "ep" || item.kind === "single" || item.kind === "podcast" ? item.source : undefined,
                  kind: item.kind === "ep" || item.kind === "single" || item.kind === "podcast" ? item.kind : undefined,
                };
                if (
                  await update({
                    ...library,
                    playlists: [copy, ...library.playlists],
                  })
                )
                  navigate(id);
              }}
            >
              Save to library
            </button>
            <button className="text-btn" onClick={() => music.addMany(list)}>
              Add to queue
            </button>
            {item.kind === "artist" && item.source && /^(?:UC[\w-]{22}|(?:sv|dz|au)_[\w-]{8})$/.test(item.source) && (
              <button
                className="text-btn"
                onClick={() => viewArtist(item.title, item.source)}
              >
                View artist
              </button>
            )}
            <DownloadButton tracks={list} />
            <ShareButton item={item} />
          </div>
        </div>
      </div>
      <SongList list={list} />
    </>
  );
}
