"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  api,
  type Account,
  type Message,
  type SharedMusic,
  message,
} from "./api";
import {
  emptyLibrary,
  playlistId,
  videoId,
  type Library,
  type Listen,
  type Track,
} from "./catalog";
import { readRecord, writeRecord } from "./storage";
import { useDownloads } from "./use-downloads";
import { usePlayer } from "./use-player";

export const themes = ["Midnight", "Paper", "Forest"] as const;
type Theme = (typeof themes)[number];
export type Panel =
  | ""
  | "manage"
  | "share"
  | "jam"
  | "hidden"
  | "account"
  | "settings"
  | "new"
  | "add"
  | "options"
  | "import"
  | "stats"
  | "lyrics"
  | "backup"
  | "sound"
  | "artists"
  | "devices"
  | "queue";

function useStudioState(start: string) {
  const [page, setPage] = useState(start);
  const [panel, open] = useState<Panel>("");
  const [selected, select] = useState<Track | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [offlineOwner, setOfflineOwner] = useState("");
  const [ready, setReady] = useState(false);
  const [incognito, pauseHistory] = useState(false);
  function setIncognito(value: boolean) {
    pauseHistory(value);
    localStorage.setItem("avren-private-" + owner, String(value));
  }
  const [candidates, cache] = useState<Track[]>([]);
  const [importSource, setSource] = useState("");
  const [importStatus, setImportStatus] = useState("");
  const consumeImportSource = useCallback(() => setSource(""), []);
  function importPlaylist(source = "") {
    setSource(source);
    open("import");
  }
  const [query, setQuery] = useState("");
  const [recent, storeRecent] = useState<string[]>([]);
  function clearSearch() {
    localStorage.removeItem("avren-search-" + owner);
    storeRecent([]);
  }
  function logSearch() {
    const term = query.trim();
    if (
      !ready ||
      incognito ||
      term.length < 2 ||
      term.length > 100 ||
      /^(https?:|spotify:)/i.test(term)
    )
      return;
    const next = [term, ...recent.filter((t) => t !== term)].slice(0, 8);
    storeRecent(next);
    try {
      localStorage.setItem("avren-search-" + owner, JSON.stringify(next));
    } catch {
      /* Storage unavailable */
    }
  }
  const [motion, setMotion] = useState(false);
  function animate(value: boolean) {
    localStorage.setItem("avren-motion", String(value));
    setMotion(value);
  }
  const [theme, setTheme] = useState<Theme>("Midnight");
  const [toast, alert] = useState("");
  const [account, setAccount] = useState<Account>({
    user: null,
    library: emptyLibrary,
    notice: "",
    registration: true,
  });
  const [incoming, setIncoming] = useState<Message | null>(null);
  const [unread, setUnread] = useState(false);
  const [sharing, setSharing] = useState<Track | SharedMusic | null>(null);
  const [shareItem, setShareItem] = useState<SharedMusic | null>(null);
  const [friendRevision, refreshFriends] = useState(0);
  const toastId = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchBox = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLElement>(null);
  const { user, library } = account;
  const owner = user?.id || offlineOwner || "guest";
  const notify = useCallback((s: string) => {
    clearTimeout(toastId.current);
    alert(s);
    toastId.current = setTimeout(() => alert(""), 3500);
  }, []);
  function navigate(view: string) {
    open("");
    music.expand(false);
    if (view !== "search") setQuery("");
    if (view === "chat") setUnread(false);
    else setSharing(null);
    if (view !== page) window.location.hash = view;
    setPage(view);
    content.current?.scrollTo(0, 0);
  }
  function appearance(value: Theme) {
    setTheme(value);
    localStorage.setItem("avren-theme", value);
  }
  const loadId = useRef(0);
  async function load(data: Account, offline = false) {
    const request = ++loadId.current;
    const key = "avren-local-owner";
    setDisconnected(offline);
    if (offline) setOfflineOwner(localStorage.getItem(key) || "");
    else {
      setOfflineOwner("");
      if (data.user) localStorage.setItem(key, data.user.id);
      else localStorage.removeItem(key);
    }
    if (!data.user) {
      try {
        data.library =
          JSON.parse(
            (await readRecord(
              offline && localStorage.getItem(key)
                ? "avren-library-" + localStorage.getItem(key)
                : "avren-guest",
            )) || "null",
          ) || emptyLibrary;
      } catch {
        data.library = emptyLibrary;
      }
    }
    if (request !== loadId.current) return;
    cache([]);
    setIncoming(null);
    setUnread(false);
    setSharing(null);
    setShareItem(null);
    const id =
      data.user?.id || (offline && localStorage.getItem(key)) || "guest";
    pauseHistory(localStorage.getItem("avren-private-" + id) === "true");
    try {
      const items = JSON.parse(
        localStorage.getItem("avren-search-" + id) || "[]",
      );
      storeRecent(
        Array.isArray(items)
          ? items.filter((t) => typeof t === "string").slice(0, 8)
          : [],
      );
    } catch {
      storeRecent([]);
    }
    setReady(true);
    setAccount(data);
  }
  useEffect(() => {
    if (page === "search") searchBox.current?.focus();
  }, [page]);
  useEffect(() => {
    if (
      process.env.NODE_ENV === "production" &&
      "serviceWorker" in navigator &&
      !navigator.userAgent.includes("AvrenLocal/")
    )
      void navigator.serviceWorker
        .register("/sw.js")
        .catch(() => notify("Offline mode unavailable"));
    const sync = () => {
      const path = location.hash.slice(1) || start;
      if (path.startsWith("import?")) {
        const link = new URLSearchParams(path.slice(7)).get("link") || "";
        const source = playlistId(link);
        if (!source && videoId(link)) {
          setQuery(link);
          setPage("search");
          open("");
          history.replaceState(null, "", "#search");
          return;
        }
        if (source) {
          setPage("library");
          setSource(source);
          open("import");
          history.replaceState(null, "", "#library");
          return;
        }
      }
      setPage(path);
      if (path !== "search") setQuery("");
      if (path === "chat") setUnread(false);
      open("");
      content.current?.scrollTo(0, 0);
    };
    const shortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        window.location.hash = "search";
        searchBox.current?.focus();
      }
    };
    const preference = localStorage.getItem("avren-motion");
    setMotion(
      preference === null
        ? !matchMedia("(prefers-reduced-motion: reduce)").matches
        : preference === "true",
    );
    const stored = localStorage.getItem("avren-theme") as Theme;
    if (themes.includes(stored)) setTheme(stored);
    sync();
    const fallbackArt = (event: Event) => {
      if (
        event.target instanceof HTMLImageElement &&
        event.target.src.startsWith("https://") &&
        event.target.src.includes("ytimg.com/")
      )
        event.target.src = "/art/records.jpg";
    };
    window.addEventListener("error", fallbackArt, true);
    window.addEventListener("hashchange", sync);
    window.addEventListener("keydown", shortcut);
    const abort = new AbortController();
    const version = loadId.current;
    api<Account>(
      "me",
      undefined,
      AbortSignal.any([abort.signal, AbortSignal.timeout(4000)]),
    )
      .then((data) => {
        if (!abort.signal.aborted && loadId.current === version)
          void load(data);
      })
      .catch(() => {
        if (!abort.signal.aborted && loadId.current === version)
          load(
            {
              user: null,
              library: emptyLibrary,
              notice: "",
              registration: true,
            },
            true,
          );
      });
    return () => {
      abort.abort();
      window.removeEventListener("error", fallbackArt, true);
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("keydown", shortcut);
    };
  }, [start, notify]);
  useEffect(() => {
    if (user)
      void writeRecord(
        "avren-library-" + user.id,
        JSON.stringify(library),
      ).catch(() => {});
  }, [user, library]);
  useEffect(() => {
    if (!disconnected || location.hostname === "offline.avren.invalid") return;
    const abort = new AbortController();
    const connect = async () => {
      const version = loadId.current;
      try {
        const data = await api<Account>(
          "me",
          undefined,
          AbortSignal.any([abort.signal, AbortSignal.timeout(5000)]),
        );
        if (!abort.signal.aborted && loadId.current === version)
          await load(data);
      } catch {
        /* Keep local playback available. */
      }
    };
    const timer = setInterval(() => {
      if (navigator.onLine) void connect();
    }, 20000);
    window.addEventListener("online", connect);
    return () => {
      abort.abort();
      clearInterval(timer);
      window.removeEventListener("online", connect);
    };
  }, [disconnected]);
  async function update(next: Library) {
    if (offlineOwner) {
      notify("Reconnect to edit your synced library.");
      return false;
    }
    if (next.playlists.length > 32) {
      notify("The library fits 32 playlists.");
      return false;
    }
    if (!user) {
      try {
        await writeRecord("avren-guest", JSON.stringify(next));
      } catch {
        notify("Storage is full.");
        return false;
      }
      setAccount((old) => (old.user ? old : { ...old, library: next }));
    } else {
      const changes = Object.fromEntries(
        Object.entries(next).filter(
          ([key, value]) => value !== library[key as keyof Library],
        ),
      );
      try {
        const saved = await api<Library>("library", changes);
        setAccount((old) =>
          old.user?.id === user.id ? { ...old, library: saved } : old,
        );
      } catch (err) {
        notify(message(err));
        return false;
      }
    }
    return true;
  }
  async function like(t: Track) {
    const liked = library.likes.some((i) => i.id === t.id);
    if (!liked && library.likes.length >= 500)
      return notify("Your liked songs list is full.");
    if (
      !(await update({
        ...library,
        likes: liked
          ? library.likes.filter((i) => i.id !== t.id)
          : [t, ...library.likes],
      }))
    )
      return;
    notify(liked ? "Removed from liked songs" : "Added to liked songs");
  }
  // A skip can arrive before the server has persisted the play. Build each
  // change on the latest pending history and commit in playback order.
  const pending = useRef<
    | {
        generation: number;
        history: Track[];
        listens: Listen[];
        saved: Promise<boolean>;
      }
    | undefined
  >(undefined);
  useEffect(() => {
    // A warm deck can begin before React has rendered the previous completion.
    if (!user && pending.current?.listens === library.listens)
      pending.current = undefined;
  }, [user, library.listens]);
  function record(t: Track, value?: Listen["feedback"]) {
    if (incognito || offlineOwner) return;
    const generation = loadId.current;
    const previous =
      pending.current?.generation === generation ? pending.current : undefined;
    let history = previous?.history ?? library.history;
    let listens = previous?.listens ?? library.listens ?? [];
    if (value) {
      const last = listens[0];
      if (last?.id !== t.id || last.feedback) return;
      listens = [{ ...last, feedback: value }, ...listens.slice(1)];
    } else {
      const listen = {
        id: t.id,
        title: t.title,
        artist: t.artist,
        at: Date.now(),
      };
      listens = [listen, ...listens].slice(0, 500);
      history = [t, ...history.filter((i) => i.id !== t.id)].slice(0, 40);
    }
    const save = () =>
      generation === loadId.current && update({ ...library, listens, history });
    const saved = (previous?.saved ?? Promise.resolve(true)).then(save);
    pending.current = { generation, history, listens, saved };
    void saved.then((success) => {
      if ((user || !success) && pending.current?.saved === saved)
        pending.current = undefined;
    });
  }
  function receive(event: string, data: unknown) {
    if (event === "friends" || event === "connected") {
      refreshFriends((n) => n + 1);
      const sender = (data as { request?: string })?.request;
      if (sender && page !== "chat") {
        setUnread(true);
        notify("@" + sender + " sent you a friend request");
      }
    }
    if (event === "message") {
      const msg = data as Message;
      setIncoming(msg);
      if (msg.author !== user?.name && page !== "chat") setUnread(true);
    }
    if (event === "library")
      setAccount((old) => ({ ...old, library: data as Library }));
    if (event === "expired")
      api<Account>("me")
        .then((data) => {
          if (!data.user) location.reload();
        })
        .catch(() => notify("Connection lost"));
  }
  const downloads = useDownloads(owner, ready, notify);
  const music = usePlayer({
    userId: user?.id,
    username: user?.name,
    fileOwner: owner,
    ready,
    incognito,
    frequent: (id) => library.listens?.some((t) => t.id === id) ?? false,
    remember: record,
    feedback: record,
    notify,
    findMusic: () => navigate("search"),
    receive,
  });
  function menu(t: Track, kind: Panel = "options") {
    select(t);
    open(kind);
  }
  function shareOptions(item: SharedMusic) {
    setShareItem(item);
    open("share");
  }
  function share(t: Track | SharedMusic) {
    setSharing(t);
    navigate("chat");
    if (!user) open("account");
  }
  return {
    owner,
    ready,
    recent,
    logSearch,
    clearSearch,
    importSource,
    consumeImportSource,
    importStatus,
    setImportStatus,
    importPlaylist,
    offlineOwner,
    incognito,
    setIncognito,
    motion,
    animate,
    candidates,
    cache,
    page,
    navigate,
    panel,
    open,
    selected,
    select,
    query,
    setQuery,
    theme,
    appearance,
    toast,
    notify,
    account,
    user,
    load,
    library,
    update,
    like,
    music,
    downloads,
    menu,
    share,
    sharing,
    shareItem,
    shareOptions,
    friendRevision,
    setSharing,
    searchBox,
    content,
    incoming,
    setIncoming,
    unread,
    setUnread,
  };
}
const Studio = createContext<ReturnType<typeof useStudioState> | null>(null);
export function StudioProvider({
  children,
  start,
}: {
  children: React.ReactNode;
  start: string;
}) {
  const state = useStudioState(start);
  return <Studio.Provider value={state}>{children}</Studio.Provider>;
}
export function useStudio() {
  const app = useContext(Studio);
  if (!app) throw new Error("Missing StudioProvider");
  return app;
}
