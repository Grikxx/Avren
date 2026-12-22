import { useEffect, useRef, useState } from "react";
import {
  Check,
  Heart,
  ListPlus,
  LogOut,
  MessageCircle,
  MonitorSpeaker,
  Plus,
  Shield,
  X,
  SquarePlay,
} from "lucide-react";
import { useStudio, themes } from "@/lib/studio";
import { api, message, type Account } from "@/lib/api";
import { Recovery } from "./player";
import { ManagePlaylist } from "./collection";
import { Lyrics } from "./lyrics";
import { Artists, Backups, Queue, Stats } from "./extras";
import "./extras.css";
import { DownloadButton } from "./downloads";
import { ExternalShare, JamButton, JamPanel, SharePanel } from "./social";
import { SoundPanel } from "./sound";
import { PlaylistImport } from "./playlist-import";
import { ArrowDownToLine, Library, ListStart, UserPlus } from "lucide-react";

function ServerLink() {
  if (
    typeof navigator === "undefined" ||
    !navigator.userAgent.includes("AvrenLocal/")
  )
    return null;
  return (
    <a className="action" href="/__avren/connect">
      <MonitorSpeaker />
      {location.hostname === "offline.avren.invalid"
        ? "Connect server"
        : "Change server"}
    </a>
  );
}
function Auth() {
  const { load, open, account } = useStudio();
  const [newUser, register] = useState(false);
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  if (
    typeof location !== "undefined" &&
    location.hostname === "offline.avren.invalid"
  )
    return (
      <div className="stack">
        <h2>Connect to Avren</h2>
        <p>
          Choose your server to sign in, search online and listen with friends.
          Local files are ready now.
        </p>
        <ServerLink />
      </div>
    );
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        wait(true);
        fail("");
        try {
          const data = await api<Account>(
            newUser ? "register" : "login",
            Object.fromEntries(new FormData(e.currentTarget)),
          );
          load(data);
          open("");
        } catch (err) {
          fail(message(err));
        } finally {
          wait(false);
        }
      }}
    >
      <h2>{newUser ? "Create account" : "Sign in to Avren"}</h2>
      <p>Keep your library, messages and playback together across devices.</p>
      <ServerLink />
      <label>
        Username
        <input
          required
          name="name"
          autoComplete="username"
          pattern="[a-zA-Z0-9_]{3,24}"
          placeholder="3–24 letters, numbers or _"
        />
      </label>
      <label>
        Password
        <input
          type="password"
          minLength={10}
          maxLength={128}
          name="password"
          autoComplete={newUser ? "new-password" : "current-password"}
          placeholder="At least 10 characters"
          required
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={pending}>
        {pending ? "Please wait…" : newUser ? "Create account" : "Sign in"}
      </button>
      {account.registration && (
        <button
          type="button"
          className="text-btn"
          onClick={() => {
            register(!newUser);
            fail("");
          }}
        >
          {newUser ? "Already registered? Sign in" : "Create an account"}
        </button>
      )}
    </form>
  );
}
function Settings() {
  const {
    incognito,
    setIncognito,
    motion,
    animate,
    user,
    open,
    appearance,
    theme,
    navigate,
    notify,
  } = useStudio();
  return (
    <div className="stack">
      <h2>Settings</h2>
      <h4>Appearance</h4>
      <div className="swatches">
        {themes.map((t) => (
          <button
            key={t}
            className={t}
            aria-pressed={theme === t}
            onClick={() => appearance(t)}
          >
            <span>{theme === t && <Check size={17} />}</span>
            {t}
          </button>
        ))}
      </div>
      <button
        className="action suggest-toggle motion-toggle"
        role="switch"
        aria-checked={motion}
        onClick={() => animate(!motion)}
      >
        Animations
        <span />
      </button>
      <button
        className="action suggest-toggle motion-toggle"
        role="switch"
        aria-checked={incognito}
        onClick={() => setIncognito(!incognito)}
      >
        Pause history
        <span />
      </button>
      <button className="action" onClick={() => open("sound")}>
        Sound settings
      </button>
      <button className="action" onClick={() => open("hidden")}>
        Hidden songs
      </button>
      <button className="action" onClick={() => open("backup")}>
        <ArrowDownToLine />
        Import and export
      </button>
      <h4>{user ? "@" + user.name : "Account"}</h4>
      <ServerLink />
      {!user && (
        <button className="primary" onClick={() => open("account")}>
          Sign in
        </button>
      )}
      <button className="action" onClick={() => open("devices")}>
        <MonitorSpeaker />
        Playback devices
      </button>
      {user?.admin && (
        <button className="action" onClick={() => navigate("admin")}>
          <Shield />
          Admin
        </button>
      )}
      {user && (
        <>
          {[false, true].map((all) => (
            <button
              className="action"
              key={String(all)}
              onClick={() => {
                localStorage.removeItem("avren-local-owner");
                api("logout", { all })
                  .then(() => location.reload())
                  .catch((e) => notify(message(e)));
              }}
            >
              <LogOut />
              Sign out {all ? "everywhere" : ""}
            </button>
          ))}
        </>
      )}
      <p>
        Playback via{" "}
        <a href="https://www.youtube.com" rel="noreferrer" target="_blank">
          YouTube
        </a>
        .{" "}
        <a
          href="https://www.youtube.com/t/terms"
          target="_blank"
          rel="noreferrer"
        >
          Terms
        </a>{" "}
        ·{" "}
        <a
          href="https://policies.google.com/privacy"
          target="_blank"
          rel="noreferrer"
        >
          Privacy
        </a>
      </p>
    </div>
  );
}
function Choices() {
  const {
    panel,
    open,
    selected: t,
    library,
    update,
    navigate,
    music,
    like,
    share,
    setQuery,
    notify,
  } = useStudio();
  if (panel === "new")
    return (
      <form
        className="stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const name = String(new FormData(e.currentTarget).get("name")).trim();
          if (!name) return;
          const id = "list-" + Date.now();
          if (
            !(await update({
              ...library,
              playlists: [
                { name, id, tracks: t ? [t] : [] },
                ...library.playlists,
              ],
            }))
          )
            return;
          navigate(id);
        }}
      >
        <h2>New playlist</h2>
        <label>
          Playlist name
          <input
            name="name"
            placeholder="Give it a name"
            maxLength={50}
            required
          />
        </label>
        <button className="primary">Create playlist</button>
      </form>
    );
  if (!t) return null;
  if (panel === "add")
    return (
      <>
        <h2>Add to playlist</h2>
        <button className="action" onClick={() => open("new")}>
          <Plus /> New playlist
        </button>
        {library.playlists.map((p) => (
          <button
            className="action"
            key={p.id}
            onClick={async () => {
              if (
                !p.tracks.some((i) => i.id === t.id) &&
                !(await update({
                  ...library,
                  playlists: library.playlists.map((i) =>
                    p === i ? { ...i, tracks: [...i.tracks, t] } : i,
                  ),
                }))
              )
                return;
              open("");
              notify("Saved to " + p.name);
            }}
          >
            <ListPlus />
            {p.name}
          </button>
        ))}
      </>
    );
  return (
    <>
      <div className="track-info">
        <img className="now-art" src={t.coverUrl} alt="" />
        <span className="labels">
          <b>{t.title}</b>
          <small>{t.artist}</small>
        </span>
      </div>
      <button
        className="action"
        onClick={() => {
          like(t);
          open("");
        }}
      >
        <Heart />
        {library.likes.some((i) => i.id === t.id)
          ? "Remove from liked songs"
          : "Like song"}
      </button>
      <button
        className="action"
        onClick={() => {
          music.playNext(t);
          open("");
        }}
      >
        <ListStart />
        Play next
      </button>
      <button
        className="action"
        onClick={() => {
          music.enqueue(t);
          open("");
        }}
      >
        <ListPlus />
        Add to queue
      </button>
      <DownloadButton tracks={[t]} song />
      <button className="action" onClick={() => open("add")}>
        <Plus />
        Add to playlist
      </button>
      <button
        className="action"
        onClick={() => {
          if (t.artistId) navigate("artist-" + t.artistId);
          else {
            setQuery(t.artist);
            navigate("search");
          }
        }}
      >
        <UserPlus /> View artist
      </button>
      {t.albumId && (
        <button
          className="action"
          onClick={() => navigate("album-" + t.albumId)}
        >
          <Library /> {t.album || "View album"}
        </button>
      )}
      <button
        className="action"
        onClick={() => {
          const followed = library.artists ?? [];
          update({
            ...library,
            artists: followed.includes(t.artist)
              ? followed.filter((a) => a !== t.artist)
              : [t.artist, ...followed],
          });
          open("");
        }}
      >
        <UserPlus />
        {library.artists?.includes(t.artist) ? "Unfollow" : "Follow"} {t.artist}
      </button>
      <details>
        <summary>Share and more</summary>
        <button
          className="action"
          onClick={() => {
            navigator.clipboard
              .writeText("https://youtu.be/" + t.id)
              .then(() => notify("Link copied"))
              .catch(() => notify("Clipboard unavailable"));
            open("");
          }}
        >
          <Library />
          Copy song link
        </button>
        <ExternalShare title={t.title} url={"https://youtu.be/" + t.id} />
        <button className="action" onClick={() => share(t)}>
          <MessageCircle />
          Send in messages
        </button>
        <button
          className="action"
          onClick={async () => {
            const hidden = library.hidden ?? [];
            if (
              await update({
                ...library,
                hidden: hidden.some((song) => song.id === t.id)
                  ? hidden.filter((song) => song.id !== t.id)
                  : [t, ...hidden].slice(0, 500),
              })
            )
              open("");
          }}
        >
          <X />{" "}
          {library.hidden?.some((song) => song.id === t.id)
            ? "Allow in Suggestions"
            : "Hide from Suggestions"}
        </button>
        <a
          className="action"
          href={"https://www.youtube.com/watch?v=" + t.id}
          rel="noreferrer"
          target="_blank"
        >
          <SquarePlay />
          Open on YouTube
        </a>
      </details>
    </>
  );
}
function Devices() {
  const { music, user, open } = useStudio();
  return (
    <>
      <h2>Playback devices</h2>
      <JamButton />
      <p>
        Control music on the device playing it, or move playback to another open
        Avren window.
      </p>
      {!user && (
        <button className="primary" onClick={() => open("account")}>
          Sign in to connect
        </button>
      )}
      {user && !music.live.devices.length && <p>Connecting…</p>}
      {music.live.devices.map((d) => (
        <button
          className="action"
          key={d.id}
          onClick={() => {
            music.transfer(d.id);
            open("");
          }}
        >
          <MonitorSpeaker />
          {d.label}
          {d.id === music.device ? " · This device" : ""}
          {d.id === music.live.active && <Check className="accent" />}
        </button>
      ))}
    </>
  );
}

export function Panels() {
  const { panel, open, library, update, owner } = useStudio();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) {
      ref.current?.querySelector(".panel")?.scrollTo(0, 0);
      ref.current?.showModal();
    } else ref.current?.close();
  }, [panel]);
  return (
    <dialog
      ref={ref}
      className={panel === "lyrics" ? "lyrics-dialog" : undefined}
      onCancel={() => open("")}
      aria-label={panel}
      onClick={(e) => {
        if (e.target === ref.current) open("");
      }}
    >
      <div className="panel" key={owner}>
        {panel && panel !== "lyrics" && (
          <>
            <button className="dismiss" title="Close" onClick={() => open("")}>
              <X size={19} />
            </button>
            <Recovery />
          </>
        )}
        <PlaylistImport />
        {panel === "jam" ? (
          <JamPanel />
        ) : panel === "share" ? (
          <SharePanel />
        ) : panel === "manage" ? (
          <ManagePlaylist />
        ) : panel === "hidden" ? (
          <>
            <h2>Hidden songs</h2>
            {library.hidden?.map((t) => (
              <button
                className="action"
                key={t.id}
                onClick={() =>
                  update({
                    ...library,
                    hidden: library.hidden?.filter((i) => i.id !== t.id),
                  })
                }
              >
                <Plus />
                Restore {t.title}
              </button>
            ))}
            {!library.hidden?.length && (
              <p>All songs can appear in Suggestions.</p>
            )}
          </>
        ) : panel === "sound" ? (
          <SoundPanel />
        ) : panel === "account" ? (
          <Auth />
        ) : panel === "settings" ? (
          <Settings />
        ) : panel === "devices" ? (
          <Devices />
        ) : panel === "queue" ? (
          <Queue />
        ) : panel === "lyrics" ? (
          <Lyrics />
        ) : panel === "stats" ? (
          <Stats />
        ) : panel === "artists" ? (
          <Artists />
        ) : panel === "backup" ? (
          <Backups />
        ) : panel && panel !== "import" ? (
          <Choices />
        ) : null}
      </div>
    </dialog>
  );
}
