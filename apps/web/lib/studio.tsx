"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, type Account, type Message, message } from "./api";
import {
  emptyLibrary,
  playlistId,
  type Library,
  type Listen,
  type Track,
} from "./catalog";
import { readRecord, writeRecord } from "./storage";
import { usePlayer } from "./use-player";

export const themes = ["Midnight", "Paper", "Forest"] as const;
type Theme = (typeof themes)[number];
export type Panel =
  | ""
  | "manage"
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
  const [sharing, setSharing] = useState<Track | null>(null);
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
    if (offline) setOfflineOwner(localStorage.getItem(key) || "");
    else {
      setOfflineOwner("");
      if (data.user) localStorage.setItem(key, data.user.id);
      else localStorage.removeItem(key);
    }
    if (!data.user) {
      try {
        data.library =
          JSON.parse((await readRecord("avren-guest")) || "null") ||
          emptyLibrary;
      } catch {
        data.library = emptyLibrary;
      }
    }
    if (request !== loadId.current) return;
    cache([]);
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
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator)
      void navigator.serviceWorker
        .register("/sw.js")
        .catch(() => notify("Offline mode unavailable"));
    const sync = () => {
      const path = location.hash.slice(1) || start;
      if (path.startsWith("import?")) {
        const source = playlistId(
          new URLSearchParams(path.slice(7)).get("link") || "",
        );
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
    window.addEventListener("hashchange", sync);
    window.addEventListener("keydown", shortcut);
    const abort = new AbortController();
    api<Account>("me", undefined, abort.signal)
      .then(load)
      .catch(() => {
        if (!abort.signal.aborted)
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
      window.removeEventListener("hashchange", sync);
      window.removeEventListener("keydown", shortcut);
    };
  }, [start, notify]);
  async function update(next: Library) {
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
  function record(t: Track, value?: Listen["feedback"]) {
    if (incognito) return;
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
    void saved.then(() => {
      if (pending.current?.saved === saved) pending.current = undefined;
    });
  }
  function receive(event: string, data: unknown) {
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
  const music = usePlayer({
    userId: user?.id,
    fileOwner: owner,
    ready,
    incognito,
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
  function share(t: Track) {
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
    menu,
    share,
    sharing,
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
