import { useEffect, useRef, useState } from "react";
import {
  Check, AudioLines, EyeOff, Shuffle,
  Heart, CircleMinus, Sparkles,
  ListPlus,
  LogOut,
  MessageCircle,
  MonitorSpeaker,
  Plus,
  Shield,
  X,
  SquarePlay,
} from "lucide-react";
import { useStudio } from "@/lib/studio";
import { useSwipe } from "./gestures";
import { api, message, type Account } from "@/lib/api";
import { browserBridge } from "@/lib/audio-cache";
import { Recovery } from "./player";
import { ManagePlaylist } from "./collection";
import { Lyrics } from "./lyrics";
import { ArtistLinks, PlayCount } from "./artists";
import { songArtists } from "@/lib/credits";
import { Artwork, CoverEditor } from "./artwork";
import { Backups, Queue } from "./extras";
import { Customize, CustomizeButton } from "./customize";
import { SongMixes } from "./song-mixes";
import "./extras.css";
import { DownloadButton } from "./downloads";
import { ExternalShare, JamButton, JamPanel, SharePanel } from "./social";
import { SoundPanel } from "./sound";
import { PlaylistImport } from "./playlist-import";
import { ArrowDownToLine, Library, ListStart, UserPlus } from "lucide-react";

function AppDownloads() {
  if (!browserBridge()) return null;
  const root = "https://github.com/Grikxx/Avren/releases/download/v1.0.1/Avren-1.0.1";
  return (
    <div className="app-downloads">
      <strong>Get Avren</strong>
      <p>On Android, play in the app. To stream in this browser, keep the signed-in desktop app open on this computer and allow local network access.</p>
      <div>
        <a href={root + ".apk"}>Android APK</a>
        <a href={root + "-x64.exe"}>Windows EXE</a>
        <a href={root + "-x86_64.AppImage"}>Linux AppImage</a>
      </div>
    </div>
  );
}

export function Auth() {
  const { load, open, panel, account, disconnected } = useStudio();
  const [newUser, register] = useState(false);
  const [error, fail] = useState("");
  const [pending, wait] = useState(false);
  const [slow, setSlow] = useState(false);
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (pending) return;
        wait(true);
        const timer = setTimeout(() => setSlow(true), 2500);
        fail("");
        try {
          const data = await api<Account>(
            newUser ? "register" : "login",
            Object.fromEntries(new FormData(e.currentTarget)),
            AbortSignal.timeout(80000),
          );
          await load(data);
          if (panel === "account") open("");
        } catch (err) {
          fail(err instanceof Error && err.name === "TimeoutError"
            ? "The server took too long. Try signing in again."
            : message(err));
        } finally {
          clearTimeout(timer);
          setSlow(false);
          wait(false);
        }
      }}
    >
      <h2>{newUser ? "Create account" : "Sign in to Avren"}</h2>
      <p>{newUser
        ? "Choose a username your friends can find you by."
        : "Your music, playlists and friends on every device."}</p>
      {(disconnected || slow) && (
        <p role="status">Connecting to Avren. After a quiet spell, the server can take about a minute to wake up.</p>
      )}
      <label>
        Username
        <input
          required
          name="name"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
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
          disabled={pending}
          onClick={() => {
            register(!newUser);
            fail("");
          }}
        >
          {newUser ? "Already registered? Sign in" : "Create an account"}
        </button>
      )}
      <AppDownloads />
    </form>
  );
}
function Settings() {
  const {
    incognito,
    setIncognito,
    music,
    user,
    open,
    navigate,
    notify,
  } = useStudio();
  return (
    <div className="stack">
      <h2>Settings</h2>
      <AppDownloads />
      <CustomizeButton/>
      <h4>Privacy</h4>
      <button
        className="action suggest-toggle motion-toggle"
        role="switch"
        aria-checked={incognito}
        onClick={() => setIncognito(!incognito)}
      >
        Pause history
        <span />
      </button>
      <h4>Playback</h4>
      <fieldset className="shuffle-style" aria-describedby="shuffle-description">
        <legend><Shuffle aria-hidden="true"/>Shuffle style</legend>
        <div>
          {[true, false].map(fresh => (
            <label key={String(fresh)}>
              <input type="radio" name="shuffle-style" checked={music.fewerRepeats === fresh}
                onChange={() => music.shuffleSettings(fresh)}/>
              <span>{music.fewerRepeats === fresh && <Check aria-hidden="true"/>}
                {fresh ? "Fewer repeats" : "Standard"}</span>
            </label>
          ))}
        </div>
        <small id="shuffle-description">
          {music.fewerRepeats
            ? "Songs you played recently are less likely to come up first."
            : "Every song has the same chance of playing first."}
        </small>
      </fieldset>
      <button className="action" onClick={() => open("sound")}>
        <AudioLines /> Sound settings
      </button>
      <button className="action" onClick={() => open("hidden")}>
        <EyeOff /> Hidden songs
      </button>
      <button className="action" onClick={() => open("backup")}>
        <ArrowDownToLine />
        Import and export
      </button>
      <h4>{user ? "@" + user.name : "Account"}</h4>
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
    viewArtist, follow,following,removeLabel,removeOne,page,
    notify,
  } = useStudio();
  const [cover,setCover]=useState<string>();
  const [playlistName, setPlaylistName] = useState("");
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
                { name, cover, id, tracks: t ? [t] : [] },
                ...library.playlists,
              ],
            }))
          )
            return;
          navigate(id);
        }}
      >
        <h2>New playlist</h2>
        <CoverEditor entry={{id:"new",name:playlistName,tracks:t?[t]:[]}} cover={cover} onChange={setCover}/>
        <label>
          Playlist name
          <input
            name="name"
            placeholder="Give it a name"
            value={playlistName}
            onChange={(e) => setPlaylistName(e.target.value)}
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
        <Artwork track={t} className="now-art" />
        <span className="labels">
          <b>{t.title}</b>
          <small><ArtistLinks track={t} /></small>
          <PlayCount track={t}/>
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
      <button className="action" onClick={() => open("mix")}>
        <Sparkles/> Song mixes and stations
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
      {!!removeLabel && (page==="history"?library.history:library.playlists.find(p=>p.id===page)?.tracks)?.some(item=>item.id===t.id) &&
          <button className="action danger" onClick={()=>removeOne(t)}><CircleMinus/>{removeLabel}</button>}
      {songArtists(t).map(({ name, id }) => (
        <button key={id ?? name} className="action" onClick={() => viewArtist(name, id)}>
          <UserPlus /> {songArtists(t).length === 1 ? "View artist" : "View " + name}
        </button>
      ))}
      {t.albumId && (
        <button
          className="action"
          onClick={() => navigate("album-" + t.albumId)}
        >
          <Library /> {t.album || "View album"}
        </button>
      )}
      {songArtists(t).map(({ name, id }) => (
        <button
          key={id ?? name}
          className="action"
          onClick={() => {
            void follow({ name, id, coverUrl: t.coverUrl });
            open("");
          }}
        >
          <UserPlus /> {following(name, id) ? "Unfollow" : "Follow"} {name}
        </button>
      ))}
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
                  : [t, ...hidden],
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
  const { panel, open, library, update, owner,toast,selected,client } = useStudio();
  const drag = useSwipe({ down: () => open("") }, "sheet");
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
      onCancel={e => { e.preventDefault(); open(panel === "customize" ? "settings" : ""); }}
      data-panel={panel}
      aria-label={panel === "mix" ? "Song mixes" : panel}
      onClick={(e) => {
        if (e.target === ref.current) open("");
      }}
    >
      {client === "android" && panel && panel !== "lyrics" && panel !== "customize" && (
        <button className="phone-grip" aria-label="Dismiss sheet" {...drag} onClick={() => open("")}><span/></button>
      )}
      {panel && panel !== "lyrics" && panel !== "customize" && (
        <button className="dismiss" title="Close" onClick={() => open("")}>
          <X size={19} />
        </button>
      )}
      <div className="panel" key={owner}>
        {panel && panel !== "lyrics" && panel !== "customize" && (
          <>
            <Recovery />
            {toast && panel!=="jam" && <small className="panel-message" role="status">{toast}</small>}
          </>
        )}
        <PlaylistImport />
        {panel === "jam" ? (
          <JamPanel />
        ) : panel === "share" ? (
          <SharePanel />
        ) : panel === "manage" || panel === "edit" ? (
          <ManagePlaylist key={panel}/>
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
        ) : panel === "customize" ? (
          <Customize/>
        ) : panel === "settings" ? (
          <Settings />
        ) : panel === "devices" ? (
          <Devices />
        ) : panel === "queue" ? (
          <Queue />
        ) : panel === "lyrics" ? (
          <Lyrics />
        ) : panel === "mix" && selected ? (
          <SongMixes track={selected} />
        ) : panel === "backup" ? (
          <Backups />
        ) : panel && panel !== "import" ? (
          <Choices key={panel}/>
        ) : null}
      </div>
    </dialog>
  );
}
