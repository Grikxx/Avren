import { CoverImage } from "./artwork";
import { askConfirm } from "./app-dialog";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Disc3,
  Flame,
  Heart,
  MessageCircle,
  Music2,
  PartyPopper,
  Send,
  Smile,
  Sticker,
  X,
} from "lucide-react";
import { api, message, type Message } from "@/lib/api";
import { playlistArtwork } from "@/lib/playlist-art";
import { isLocal } from "@/lib/local-audio";
import { useStudio } from "@/lib/studio";
import { FriendTools, JamButton, useFriends } from "./social";
import { Row } from "./browse";

const stickers = [
  { id: "vinyl", Icon: Disc3, text: "On repeat" },
  { id: "fire", Icon: Flame, text: "Fire!" },
  { id: "encore", Icon: PartyPopper, text: "Encore!" },
  { id: "love", Icon: Heart, text: "Love it" },
];
function Decal({ id }: { id: string }) {
  const s = stickers.find((i) => i.id === id)!;
  return (
    <span className={"decal " + id}>
      <s.Icon />
      {s.text}
    </span>
  );
}
function merge(previous: Message[], items: Message[]) {
  return [...new Map([...previous, ...items].map((m) => [m.id, m])).values()]
    .sort((a, b) => a.id - b.id)
    .slice(-100);
}
export function Chat() {
  const { user, open, notify, sharing, setSharing, incoming, music, navigate } =
    useStudio();
  const friends = useFriends();
  const contacts = friends.people.friends;
  const [peer, choose] = useState("");
  const [filter, search] = useState("");
  const [text, edit] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [panel, show] = useState("");
  const [sending, wait] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const listener = user?.name;
  useEffect(() => {
    if (peer && !contacts.includes(peer)) {
      choose("");
      edit("");
    }
  }, [peer, contacts]);
  useEffect(() => {
    setMessages([]);
    if (!peer) return;
    const abort = new AbortController();
    function sync() {
      api<Message[]>(
        "messages?with=" + encodeURIComponent(peer),
        undefined,
        abort.signal,
      )
        .then((rows) => {
          if (!abort.signal.aborted) setMessages((old) => merge(old, rows));
        })
        .catch((e) => {
          if (!abort.signal.aborted) notify(message(e));
        });
    }
    sync();
    window.addEventListener("online", sync);
    return () => {
      abort.abort();
      window.removeEventListener("online", sync);
    };
  }, [peer, notify]);
  useEffect(() => {
    if (!incoming) return;
    const other =
      incoming.author === listener ? incoming.recipient : incoming.author;

    if (other === peer) setMessages((old) => merge(old, [incoming]));
  }, [incoming, peer, listener]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [messages, panel]);
  async function send(sticker?: string) {
    if (sending || !peer || (!text.trim() && !sharing && !sticker)) return;
    wait(true);
    try {
      const row = await api<Message>("messages", {
        recipient: peer,
        text,
        track: sharing && "id" in sharing ? sharing : undefined,
        music: sharing && "kind" in sharing ? sharing : undefined,
        sticker,
      });
      setMessages((old) => merge(old, [row]));
      show("");
      edit("");
      setSharing(null);
    } catch (e) {
      notify(message(e));
    } finally {
      wait(false);
    }
  }
  if (!user)
    return (
      <div className="empty">
        <MessageCircle />
        <h2>Chat with friends</h2>
        <p>Sign in to send messages, songs and stickers.</p>
        <button className="primary" onClick={() => open("account")}>
          Sign in
        </button>
      </div>
    );
  return (
    <section className={"chat " + (peer ? "thread-open" : "")}>
      <div className="contacts">
        <h2>{sharing ? "Send music" : "Friends"}</h2>
        <JamButton />
        <FriendTools {...friends} />
        {contacts.length > 4 && (
          <input
            className="field"
            value={filter}
            onChange={(e) => search(e.target.value)}
            placeholder="Filter friends"
            aria-label="Filter friends"
          />
        )}
        {contacts
          .filter((i) => i.toLowerCase().includes(filter.toLowerCase()))
          .map((name) => (
            <button
              key={name}
              className={"action " + (name === peer ? "chosen" : "")}
              onClick={() => {
                choose(name);
                show("");
                edit("");
              }}
              disabled={sending}
            >
              <span className="avatar">{name[0]}</span>
              {name}
            </button>
          ))}
        {!contacts.length && (
          <p>Search by username. You can chat once your friend accepts.</p>
        )}
      </div>
      {!peer ? (
        <div className="empty">
          <MessageCircle />
          <p>
            {sharing
              ? "Choose who to send " + sharing.title + " to."
              : "Choose a friend to start chatting."}
          </p>
        </div>
      ) : (
        <div className="conversation">
          <div className="peer">
            <button title="All chats" onClick={() => choose("")}>
              <ArrowLeft />
            </button>
            <b>{peer}</b>
            <button
              className="text-btn friend-status"
              onClick={async () => {
                if (await askConfirm("Remove @" + peer + " from friends?", { okLabel: "Remove" }))
                  void friends.change("remove", peer);
              }}
            >
              Remove friend
            </button>
          </div>
          {music.jam.invitations.includes(peer) && (
            <button className="action accent" onClick={() => open("jam")}>
              @{peer} invited you to a Jam · View invite
            </button>
          )}
          <div className="thread" aria-live="polite">
            {messages.map((m) => (
              <div
                className={"bubble " + (m.author === user.name ? "mine" : "")}
                key={m.id}
              >
                {m.sticker && <Decal id={m.sticker} />}
                {m.track && <Row track={m.track} list={[m.track]} />}
                {m.attachment && (
                  <button
                    className="track-info shared-music"
                    onClick={() => navigate("share-" + m.attachment!.id)}
                  >
                    <CoverImage className="now-art"
                      url={m.attachment.kind==="playlist" && !m.attachment.coverUrl.startsWith("data:") ? playlistArtwork(m.attachment.title) : m.attachment.coverUrl}
                    />
                    <span className="labels">
                      <b>{m.attachment.title}</b>
                      <small>
                        {m.attachment.kind==="ep"?"EP":m.attachment.kind} · {m.attachment.count} {m.attachment.kind==="podcast"?"episodes":"songs"}
                      </small>
                    </span>
                  </button>
                )}
                {m.text && <div>{m.text}</div>}
                <small>
                  {new Date(m.sent).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
              </div>
            ))}
            <div ref={end} />
          </div>
          {panel === "emoji" && (
            <div className="picker">
              {"🎧 🔥 ❤️ 😂 👀 🫶 🎶 💿 🎸 🥹 🙌 💯".split(" ").map((e) => (
                <button
                  key={e}
                  onClick={() => edit((t) => (t + e).slice(0, 2000))}
                >
                  {e}
                </button>
              ))}
            </div>
          )}
          {panel === "stickers" && (
            <div className="picker">
              {stickers.map((s) => (
                <button key={s.id} onClick={() => send(s.id)}>
                  <Decal id={s.id} />
                </button>
              ))}
            </div>
          )}
          {sharing && (
            <div className="attached">
              <Music2 size={16} />
              {sharing.title}
              <button
                title="Remove attachment"
                onClick={() => setSharing(null)}
              >
                <X />
              </button>
            </div>
          )}
          <form
            className="compose"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <button
              type="button"
              title="Attach current song"
              disabled={!music.state.track.id || isLocal(music.state.track)}
              onClick={() => setSharing(music.state.track)}
            >
              <Music2 />
            </button>
            <input
              className="field"
              aria-label="Message"
              value={text}
              maxLength={2000}
              onChange={(e) => edit(e.target.value)}
              placeholder="Message"
              disabled={sending}
            />
            <button
              type="button"
              title="Emoji"
              onClick={() => show(panel === "emoji" ? "" : "emoji")}
            >
              <Smile />
            </button>
            <button
              type="button"
              title="Stickers"
              onClick={() => show(panel === "stickers" ? "" : "stickers")}
            >
              <Sticker />
            </button>
            <button title="Send" className="accent" disabled={sending}>
              <Send />
            </button>
          </form>
        </div>
      )}
    </section>
  );
}

type AdminData = {
  registration: number;
  notice: string;
  users: { id: string; name: string; admin: number; disabled: number }[];
};
export function Admin() {
  const { user, notify, load } = useStudio();
  const [data, setData] = useState<AdminData>();
  useEffect(() => {
    if (user?.admin)
      api<AdminData>("admin")
        .then(setData)
        .catch((e) => notify(message(e)));
  }, [user, notify]);
  async function save(change: object) {
    try {
      await api("admin", change);
      setData(await api<AdminData>("admin"));
      load(await api("me"));
      notify("Changes saved");
    } catch (e) {
      notify(message(e));
    }
  }
  if (!user?.admin || !data)
    return <div className="empty">Administrator access required.</div>;
  return (
    <div className="admin stack">
      <h1>Admin</h1>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void save({
            notice: form.get("notice"),
            registration: form.has("registration"),
          });
        }}
      >
        <label>
          Home announcement
          <input
            defaultValue={data.notice}
            name="notice"
            maxLength={180}
            placeholder="Optional message for everyone"
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            defaultChecked={!!data.registration}
            name="registration"
          />
          Allow new registrations
        </label>
        <button className="primary">Save settings</button>
      </form>
      <h2>Accounts</h2>
      {data.users.map((u) => (
        <div className="member" key={u.id}>
          {u.name}
          {u.admin ? (
            "Admin"
          ) : (
            <button
              className="secondary"
              onClick={async () => {
                if (
                  u.disabled ||
                  (await askConfirm("Sign out and suspend @" + u.name + "?", { okLabel: "Suspend" }))
                )
                  void save({ id: u.id, disabled: !u.disabled });
              }}
            >
              {u.disabled ? "Restore" : "Suspend"}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
