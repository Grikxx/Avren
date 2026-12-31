"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
} from "react";
import {
  api,
  apiMe,
  transientError,
  type Account,
  type Message,
  type SharedMusic,
  message,
} from "./api";
import {
  type SearchCategory,
  emptyLibrary,
  playlistId,
  videoId,
  type Library,
  type ArtistProfile,
  type Listen,
  type Track,
} from "./catalog";
import {
  playlistEdit, applyPlaylistEdit, applyListenEdit, type ListenEdit, portablePlaylist, portableTrack, validCover, type PlaylistEdit,
} from "./library-sync";
import { readRecord, writeRecord } from "./storage";
import { defaults, rowHeights, readAppearance, type Preferences } from "./appearance";
import { songArtists } from "./credits";
import { useDownloads } from "./use-downloads";
import { usePlayer } from "./use-player";
import { Preloads } from "./preload";
import { fallbackCover } from "./cover";
import { rememberArtistNameHint } from "./search-client";
import { setCatalogSession } from "./catalog-session";
import { ArtistDirectory, artistKey } from "./artist-directory";
import { cleanArtistName } from "./canonical";
import { findSaavnArtistId, hasLocalMetaBridge, clientSyntheticId, rememberEntityRawId } from "./device-meta";

export const themes = ["Midnight", "Ember", "Iris", "Ocean", "Forest", "Paper"] as const;
type Theme = (typeof themes)[number];
export type Panel =
  | ""
  | "manage"
  | "edit"
  | "share"
  | "jam"
  | "hidden"
  | "account"
  | "settings"
  | "customize"
  | "new"
  | "add"
  | "options"
  | "import"
  | "mix"
  | "lyrics"
  | "backup"
  | "sound"
  | "devices"
  | "queue";

function useStudioState(start: string) {
  const [client, setClient] = useState<"web" | "android" | "desktop">("web");
  const [refreshing, setRefreshing] = useState(false);
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState(start);
  const [panel, open] = useState<Panel>("");
  const [selected, select] = useState<Track | null>(null);
  const [disconnected, setDisconnected] = useState(false);
  const [offlineOwner, setOfflineOwner] = useState("");
  const [ready, setReady] = useState(false);
  const [incognito, pauseHistory] = useState(false);
  function setIncognito(value: boolean) {
    setCatalogSession(owner, value);
    cache([]);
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
  const [category, setCategory] = useState<SearchCategory>("all");
  const [query, setQuery] = useState("");
  const [phoneSearch, setPhoneSearch] = useState(false);
  function closePhoneSearch() {
    setPhoneSearch(false);
    setQuery("");
    setCategory("all");
  }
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
  const [design, setDesign] = useState(defaults);
  function customize(change: Partial<Preferences>) {
    const next = { ...design, ...change };
    setDesign(next);
    try {
      localStorage.setItem("avren-appearance", JSON.stringify(next));
    } catch {
      notify("Changes apply until you close this page. Storage is unavailable.");
    }
  }
  const [theme, setTheme] = useState<Theme>("Midnight");
  const [toast, alert] = useState("");
  const [undo,setUndo]=useState<{owner:string;page:string;track:Track;index:number;listens:Listen[]}>();
  // Entries stay in memory to avoid persisting private searches in browser history.
  type Visit={view:string;top:number;query:string;category:typeof category};
  const visits=useRef<Visit[]>([]);
  const cursor=useRef(0);
  const [arrows,setArrows]=useState({back:false,forward:false});
  const restoreScroll=useRef(0);
  function go(delta:-1|1){
    const nextIdx = cursor.current + delta;
    const entry = visits.current[nextIdx];
    if(!entry) return;
    if(client==="android"){
      const cur = visits.current[cursor.current];
      if(cur) cur.top = content.current?.scrollTop ?? cur.top;
      cursor.current = nextIdx;
      restoreScroll.current = entry.top ?? 0;
      setPhoneSearch(false);
      setArrows({back:nextIdx>0,forward:nextIdx+1<visits.current.length});
      setPage(entry.view);
      setQuery(entry.query ?? "");
      setCategory(entry.category ?? "all");
      if(entry.view==="chat") setUnread(false);
      if(entry.view==="stats") invite(false);
      open("");
      window.history.replaceState({...window.history.state,avrenIndex:nextIdx},"","#"+entry.view);
      if (entry.view === page) content.current?.scrollTo(0, entry.top ?? 0);
      return;
    }
    window.history.go(delta);
  }
  const [account, setAccount] = useState<Account>({
    user: null,
    library: emptyLibrary,
    notice: "",
    registration: true,
  });
  const [incoming, setIncoming] = useState<Message | null>(null);
  const [unread, setUnread] = useState(false);
  const [challengeInvite, invite] = useState(false);
  const [sharing, setSharing] = useState<Track | SharedMusic | null>(null);
  const [shareItem, setShareItem] = useState<SharedMusic | null>(null);
  const [friendRevision, refreshFriends] = useState(0);
  const toastId = useRef<ReturnType<typeof setTimeout>>(undefined);
  const searchBox = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLElement>(null);
  const { user, library } = account;
  const owner = user?.id || offlineOwner;
  const directory = useMemo(() => new ArtistDirectory(owner || "", incognito), [owner, incognito]);
  useEffect(() => { if (revision) directory.invalidate(); }, [revision, directory]);
  const [preloads] = useState(() => new Preloads());
  useEffect(() => () => preloads.dispose(), [owner, incognito, revision, preloads]);
  const unlocked = ready && !!owner;
  const notify = useCallback((s: string) => {
    clearTimeout(toastId.current);
    setUndo(undefined);
    alert(s);
    toastId.current = setTimeout(() => alert(""), 3500);
  }, []);
  function navigate(view: string) {
    open("");
    music.expand(false);
    if (client === "android" && view === "search") {
      setPhoneSearch(true);
      return;
    }
    setPhoneSearch(false);
    if (view !== "search") {setQuery("");setCategory("all");}
    if (view === "chat") setUnread(false);
    else setSharing(null);
    if (view === "stats") invite(false);
    let top = 0;
    if (page !== view && (view === "suggestions" ||
        (client === "android" && ["home", "library", "stats"].includes(view)))) {
      for (let index = cursor.current; index >= 0; index--) {
        const past = visits.current[index];
        if (past?.view === view) { top = past.top; break; }
      }
    }
    if (view !== page) {
      const cur = visits.current[cursor.current];
      if (cur && content.current) cur.top = content.current.scrollTop;
      const next=++cursor.current;
      visits.current.splice(next,Infinity,{view,top,query:"",category:"all"});
      if (client === "android") window.history.replaceState({avrenIndex:next},"","#"+view);
      else window.history.pushState({avrenIndex:next},"","#"+view);
      setArrows({back:true,forward:false});
    }
    restoreScroll.current=top;
    setPage(view);
    if (client !== "android" || view === page) content.current?.scrollTo(0, top);
    if(view==="search") searchBox.current?.focus();
  }
  function appearance(value: Theme) {
    setTheme(value);
    localStorage.setItem("avren-theme", value);
  }
  const loadId = useRef(0);
  const meEtag = useRef<{ owner: string; tag: string } | undefined>(undefined);
  async function load(data: Account, offline = false) {
    const request = ++loadId.current;
    const key = "avren-local-owner";
    let cached = "";
    if (data.user) {
      localStorage.setItem("avren-local-expires", String(data.expires ?? 0));
      localStorage.setItem(key, data.user.id);
    } else if (offline && Number(localStorage.getItem("avren-local-expires")) > Date.now()) {
      const id = localStorage.getItem(key);
      if (id && /^[\w-]{43}$/.test(id)) {
        try {
          const snapshot = await readRecord("avren-library-" + id);
          if (snapshot && localStorage.getItem(key) === id) {
            data.library = JSON.parse(snapshot);
            cached = id;
          }
        } catch {
          /* A broken or missing snapshot requires an online sign-in. */
        }
      }
    } else {
      localStorage.removeItem(key);
      localStorage.removeItem("avren-local-expires");
    }
    if (request !== loadId.current) return;
    if (!data.user && !cached) {
      setPhoneSearch(false);
      setQuery("");
      setCategory("all");
    }
    setDisconnected(offline);
    setOfflineOwner(cached);
    cache([]);
    setIncoming(null);
    setUnread(false);
    setSharing(null);
    setShareItem(null);
    const id = data.user?.id || cached;
    const privateMode = localStorage.getItem("avren-private-" + id) === "true";
    setCatalogSession(id, privateMode);
    pauseHistory(privateMode);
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
    invite(!!data.challengeInvite && location.hash !== "#stats");
    setAccount(data);
  }
  useEffect(() => {
    const el=content.current;
    const entry=visits.current[cursor.current];
    if (!el || !entry || entry.view!==page) return;
    const remember=()=>{entry.top=el.scrollTop;};
    el.addEventListener("scroll",remember);
    return ()=>el.removeEventListener("scroll",remember);
  },[page, unlocked]);
  useEffect(()=>{
    const visit=visits.current[cursor.current];
    if(!phoneSearch && visit && visit.view===page){
      visit.query=query;visit.category=category;
    }
  },[page,query,category,phoneSearch]);
  // Scroll the incoming tab before its first paint. Scrolling the outgoing
  // one first flashed its header and clamped deep offsets to its height.
  useLayoutEffect(() => {
    if (client === "android") content.current?.scrollTo(0, restoreScroll.current);
  }, [client, page, unlocked]);
  useEffect(()=>{
    if (page === "search") searchBox.current?.focus({preventScroll:true});
    const el=content.current;
    const target=restoreScroll.current;
    if(!el || !el.firstElementChild || !target) return;
    // Search results and remote collections can arrive after the page mounts.
    const observer=new ResizeObserver(()=>{
      el.scrollTop=target;
      if(Math.abs(el.scrollTop-target)<1) observer.disconnect();
    });
    observer.observe(el.firstElementChild);
    const stop=()=>observer.disconnect();
    const timer=setTimeout(stop,8000);
    el.addEventListener("wheel",stop);
    el.addEventListener("touchstart",stop);
    return ()=>{clearTimeout(timer);stop();el.removeEventListener("wheel",stop);el.removeEventListener("touchstart",stop);};
  },[page, unlocked]);
  useEffect(() => {
    const ua = navigator.userAgent;
    const android = ua.includes("AvrenLocal/") && ua.includes("Android");
    if (ua.includes("AvrenLocal/")) setClient(ua.includes("Android") ? "android" : "desktop");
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
      if (android) {
        const link = path.startsWith("import?") ? new URLSearchParams(path.slice(7)).get("link") : "";
        if (path === "search" || (link && !playlistId(link) && videoId(link))) {
          history.replaceState(history.state, "", "#" + (visits.current[cursor.current]?.view || start));
          setQuery(link || "");
          setCategory("all");
          open("");
          setPhoneSearch(true);
          return;
        }
        setPhoneSearch(false);
      }
      const index=history.state?.avrenIndex;
      const past=typeof index==="number" ? visits.current[index] : undefined;
      if(past?.view===path) cursor.current=index;
      else {
        const next=visits.current.length ? cursor.current+1 : 0;
        cursor.current=next;
        visits.current.splice(next,Infinity,{view:path,top:0,query:"",category:"all"});
        history.replaceState({...history.state,avrenIndex:next},"");
      }
      setArrows({back:cursor.current>0,forward:cursor.current+1<visits.current.length});
      restoreScroll.current=past?.top ?? 0;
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
      setQuery(past?.query ?? "");
      setCategory(past?.category ?? "all");
      if (path === "chat") setUnread(false);
      if (path === "stats") invite(false);
      open("");
      if (!android) content.current?.scrollTo(0, 0);
    };
    const shortcut = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (android) setPhoneSearch(true);
        else window.location.hash = "search";
        searchBox.current?.focus();
      }
    };
    const preference = localStorage.getItem("avren-motion");
    setMotion(
      preference === null
        ? !matchMedia("(prefers-reduced-motion: reduce)").matches
        : preference === "true",
    );
    setDesign(readAppearance(localStorage.getItem("avren-appearance")));
    const stored = localStorage.getItem("avren-theme") as Theme;
    if (themes.includes(stored)) setTheme(stored);
    sync();
    const fallbackArt = (event: Event) => {
      if (
        event.target instanceof HTMLImageElement &&
        event.target.src.startsWith("https://") &&
        /^(i.ytimg.com|lh3.googleusercontent.com|yt3.googleusercontent.com|yt3.ggpht.com)$/.test(new URL(event.target.src).hostname)
      ) {
        fallbackCover(event.target);
      }
    };
    window.addEventListener("error", fallbackArt, true);
    window.addEventListener("hashchange", sync);
    window.addEventListener("keydown", shortcut);
    const abort = new AbortController();
    const version = loadId.current;
    apiMe(
      undefined,
      AbortSignal.any([abort.signal, AbortSignal.timeout(
        localStorage.getItem("avren-local-owner") ? 1500 : 3500,
      )]),
    )
      .then((res) => {
        if (!abort.signal.aborted && loadId.current === version && !res.notModified) {
          if (res.data.user && res.etag) meEtag.current = { owner: res.data.user.id, tag: res.etag };
          void load(res.data);
        }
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
    if (!unlocked) return;
    const lock = () => {
      localStorage.removeItem("avren-local-owner");
      location.reload();
    };
    const changed = (event: StorageEvent) => {
      if (event.key === "avren-local-owner" && event.newValue !== owner)
        location.reload();
    };
    const expiry = Number(localStorage.getItem("avren-local-expires"));
    const timer = offlineOwner ? setTimeout(lock, Math.max(0, expiry - Date.now())) : undefined;
    window.addEventListener("avren-session-ended", lock);
    window.addEventListener("storage", changed);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("avren-session-ended", lock);
      window.removeEventListener("storage", changed);
    };
  }, [unlocked, owner, offlineOwner]);
  useEffect(() => {
    if (user)
      void writeRecord(
        "avren-library-" + user.id,
        JSON.stringify(library),
      ).catch(() => {});
  }, [user, library]);
  useEffect(() => {
    if (!disconnected) return;
    const abort = new AbortController();
    let busy = false;
    let delayMs = 20000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleNext = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (navigator.onLine) void connect();
        else scheduleNext();
      }, delayMs);
      delayMs = Math.min(60000, delayMs * 2);
    };
    const connect = async (resetBackoff = false) => {
      if (resetBackoff) delayMs = 20000;
      if (busy) return;
      busy = true;
      const version = loadId.current;
      try {
        // Lightweight HEAD /hi probe (242 B) before pulling /api/me
        const ping = await fetch("/hi", {
          method: "HEAD",
          cache: "no-store",
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
        });
        if (!ping.ok) throw new Error("offline");
        const res = await apiMe(
          meEtag.current?.owner === offlineOwner ? meEtag.current.tag : undefined,
          AbortSignal.any([abort.signal, AbortSignal.timeout(25000)]),
        );
        if (!abort.signal.aborted && loadId.current === version) {
          if (res.notModified) return;
          if (offlineOwner && res.data.user?.id !== offlineOwner) {
            localStorage.removeItem("avren-local-owner");
            location.reload();
            return;
          }
          if (res.data.user && res.etag) meEtag.current = { owner: res.data.user.id, tag: res.etag };
          await load(res.data);
        }
      } catch {
        /* Keep local playback available. */
      } finally {
        busy = false;
        if (!abort.signal.aborted) scheduleNext();
      }
    };
    const wake = () => { if (navigator.onLine) void connect(true); };
    if (navigator.onLine) void connect(true);
    else scheduleNext();
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    window.addEventListener("avren-resume", wake);
    return () => {
      abort.abort();
      clearTimeout(timer);
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      window.removeEventListener("avren-resume", wake);
    };
  }, [disconnected, offlineOwner]);
  async function update(next: Library, listenEdit?: ListenEdit, onError?: (message: string) => void) {
    if (!user) {
      notify("Reconnect to edit your synced library.");
      return false;
    }
    const changes = Object.fromEntries(
      Object.entries(next).filter(
        ([key, value]) => value !== library[key as keyof Library],
      ),
    );
    const edit = Object.keys(changes).length === 1 && changes.playlists
      ? playlistEdit(library.playlists, next.playlists) : undefined;
    if (!edit && changes.playlists) changes.playlists = next.playlists.map(portablePlaylist);
    if (changes.likes) changes.likes = next.likes.map(portableTrack);
    if (!listenEdit && changes.history) changes.history = next.history.map(portableTrack);
    if (changes.hidden && next.hidden) changes.hidden = next.hidden.map(portableTrack);
    const generation = loadId.current;
    type Saved = Library | { ok: true; patch?: Partial<Library> };
    const body = edit || listenEdit
      ? { playlistEdit: edit, listenEdit, device: music.device || undefined } : changes;
    const submit = () => api<Saved>("library", body, AbortSignal.timeout(listenEdit ? 10000 : 45000));
    try {
      const saved = await submit().catch(async (error) => {
        // Only the serialized history writer may retry its idempotent patch.
        if (!listenEdit || !transientError(error)) throw error;
        await new Promise(resolve => setTimeout(resolve, 1200));
        if (generation !== loadId.current) throw error;
        return submit();
      });
      if (generation !== loadId.current) return false;
      meEtag.current = undefined;
      setAccount((old) => {
        if (old.user?.id !== user.id) return old;
        const merged = edit ? applyPlaylistEdit(old.library, edit)
          : listenEdit ? applyListenEdit(old.library, listenEdit)
          : "ok" in saved ? { ...old.library, ...saved.patch } : saved;
        return { ...old, library: merged };
      });
    } catch (err) {
      if (generation !== loadId.current) return false;
      if (listenEdit && transientError(err)) {
        console.warn("History sync is offline");
      } else (onError ?? notify)(message(err));
      return false;
    }
    return true;
  }
  const likedIds = useMemo(()=>new Set(library.likes.map(t=>t.id)),[library.likes]);
  const listEntry=library.playlists.find(p=>p.id===page);
  const removeLabel=page==="history"?"Remove from history":listEntry?"Remove from playlist":"";
  async function removeOne(track:Track){
    const items=listEntry?.tracks ?? library.history;
    const index=items.findIndex(t=>t.id===track.id);
    if (!removeLabel || index<0) return;
    const tracks=items.filter(t=>t.id!==track.id);
    const listens=page==="history" ? library.listens?.filter(t=>t.id===track.id)??[] : [];
    const ok=await update(listEntry ? {...library,playlists:library.playlists.map(p=>p===listEntry?{...p,tracks}:p)} :
      {...library,history:tracks,listens:library.listens?.filter(t=>t.id!==track.id)});
    if(ok){
      open("");
      notify("Removed from "+(listEntry?.name??"history"));
      setUndo({owner,page,track,index,listens});
    }
  }
  async function undoRemove(){
    if(!undo || owner!==undo.owner)return;
    const entry=library.playlists.find(p=>p.id===undo.page);
    if(!entry && undo.page!=="history")return notify("Playlist no longer available");
    const tracks=[...(entry?.tracks ?? library.history)];
    if(!tracks.some(t=>t.id===undo.track.id)) tracks.splice(undo.index,0,undo.track);
    if(await update(entry ? {...library,playlists:library.playlists.map(p=>p===entry?{...p,tracks}:p)} :
        {...library, history:tracks,listens:[...undo.listens,...(library.listens??[])].sort((a,b)=>b.at-a.at)})) notify("Song restored");
  }
  async function follow(profile: ArtistProfile) {
    const artists = library.artists ?? [];
    const previous = library.artistProfiles ?? [];
    const matching = previous.find(a=>profile.id && a.id === profile.id);
    const name = matching?.name ?? profile.name;
    const removing = artists.includes(name);
    const profiles = previous.filter(a=>a.name !== name);
    if (await update({
      ...library,
      artists: removing ? artists.filter(a=>a !== name) : [name, ...artists],
      artistProfiles: removing ? profiles : [profile, ...profiles],
    })) {
      notify(removing ? "Unfollowed " + name : "Following " + name);
      return true;
    }
    return false;
  }
  function following(name: string,id?: string) {
    return !!(library.artists?.includes(name) || (id && library.artistProfiles?.some(a=>a.id===id)));
  }
  const artistRequest = useRef<AbortController | null>(null);
  const [findingArtist, setFindingArtist] = useState("");
  useEffect(() => {
    setFindingArtist("");
    return () => artistRequest.current?.abort();
  }, [page, panel, owner, incognito]);
  async function viewArtist(name: string, id?: string): Promise<void> {
    artistRequest.current?.abort();
    setFindingArtist("");
    if (id) {
      const primary = directory.resolve(id);
      if (name) rememberArtistNameHint(primary, cleanArtistName(name));
      return navigate("artist-" + primary);
    }

    const query = cleanArtistName(name);
    if (query && !directory.ambiguous(query)) {
      const matches = (value: string) => artistKey(value) === artistKey(query);
      const candidates = new Set<string>();
      const known = directory.byName(query);
      if (known) candidates.add(known);
      for (const profile of library.artistProfiles ?? []) {
        if (profile.id && matches(profile.name)) candidates.add(directory.resolve(profile.id));
      }
      for (const list of [library.history, library.likes, ...library.playlists.map(p => p.tracks)]) {
        for (const song of list) {
          if (!song.artistId && !song.artists) continue;
          for (const credit of songArtists(song)) {
            if (credit.id && matches(credit.name)) candidates.add(directory.resolve(credit.id));
          }
        }
      }
      if (candidates.size === 1) return viewArtist(query, [...candidates][0]!);
      if (candidates.size > 1) {
        setQuery(query);
        setCategory("artist");
        return navigate("search");
      }
      // Legacy imports can have only a display name. Never guess between
      // multiple profiles or substitute the first search result.
      if (query.length >= 2) {
        const request = new AbortController();
        artistRequest.current = request;
        setFindingArtist(name);
        if (hasLocalMetaBridge()) {
          const raw = await findSaavnArtistId(query, request.signal).catch(() => undefined);
          if (request.signal.aborted) return;
          if (raw) {
            const local = clientSyntheticId("sv", raw);
            rememberEntityRawId(local, raw);
            return viewArtist(query, local);
          }
        }
        const rows = await api<{ id: string; title: string }[]>(
          "search", { query, kind: "artist" }, request.signal,
        ).catch(() => []);
        if (request.signal.aborted) return;
        setFindingArtist("");
        const exact = rows.filter((r) => /^(?:UC[\w-]{22}|(?:sv|au|dz)_[\w-]{8})$/.test(r.id) && matches(r.title));
        if (exact.length === 1) {
          return viewArtist(exact[0]!.title, exact[0]!.id);
        }
      }
    }
    setQuery(query);
    setCategory("artist");
    navigate("search");
  }
  async function like(t: Track) {
    const liked = library.likes.some((i) => i.id === t.id);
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
    pending.current = undefined;
  }, [owner]);
  function record(t: Track, data: Pick<Listen, "seconds" | "source" | "jam" | "feedback" | "origin">) {
    if (incognito || !user) return;
    const generation = loadId.current;
    const previous =
      pending.current?.generation === generation ? pending.current : undefined;
    let history = previous?.history ?? library.history;
    let listens = previous?.listens ?? library.listens ?? [];
    if (!data.source) {
      const last = listens[0];
      if (last?.id !== t.id || last.feedback) return;
      const seconds = Math.round(((last.seconds ?? 0) + (data.seconds ?? 0)) * 10) / 10;
      listens = [{ ...last, seconds, feedback: data.feedback }, ...listens.slice(1)];
    } else {
      const song = portableTrack(t);
      const listen = {
        ...data,
        origin: data.origin && {
          ...data.origin, name: data.origin.name.slice(0, 120),
          coverUrl: validCover(data.origin.coverUrl) ? data.origin.coverUrl : undefined,
        },
        id: song.id,
        title: song.title,
        artist: song.artist,
        at: Date.now(),
      };
      listens = [listen, ...listens];
      history = [t, ...history.filter((i) => i.id !== t.id)];
    }
    const save = () =>
      generation === loadId.current && update({ ...library, listens, history }, { entry: listens[0]!, track: portableTrack(t) });
    const saved = (previous?.saved ?? Promise.resolve(true)).then(save);
    pending.current = { generation, history, listens, saved };
    void saved.then(() => {
      if (pending.current?.saved === saved)
        pending.current = undefined;
    });
  }
  const manualSync = useRef(0);
  function receive(event: string, data: unknown) {
      if (event === "reconnected" && Date.now() - manualSync.current > 3000) {
      // Conditional ETag GET /api/me returns 304 (0 B body) when library is unchanged.
      const version = loadId.current;
      const tag = meEtag.current?.owner === owner ? meEtag.current.tag : undefined;
      void apiMe(tag, AbortSignal.timeout(15000)).then((res) => {
        if (loadId.current !== version || pending.current || res.notModified) return;
        const snapshot = res.data;
        if (snapshot.user?.id !== owner) {
          window.dispatchEvent(new Event("avren-session-ended"));
          return;
        }
        if (res.etag) meEtag.current = { owner, tag: res.etag };
        setAccount(previous => previous === account ? snapshot : previous);
      }).catch(() => {});
    }
    if (event === "friends" || event === "connected" || event === "reconnected") {
      refreshFriends((n) => n + 1);
      const challenge = (data as {challenge?:string} | null)?.challenge;
      if (challenge && page !== "stats") {
        invite(true);
        notify("@" + challenge + ((data as {comparing?: boolean}).comparing
          ? " invited you to compare listening stats." : " challenged you. Open Stats to join."));
      }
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
    if (event === "library") {
      meEtag.current = undefined;
      setAccount((old) => ({ ...old, library: data as Library }));
    }
    if (event === "listen-edit") {
      meEtag.current = undefined;
      setAccount(old => ({ ...old, library: applyListenEdit(old.library, data as ListenEdit) }));
    }
    if (event === "playlist-edit") {
      meEtag.current = undefined;
      setAccount(old => ({ ...old, library: applyPlaylistEdit(old.library, data as PlaylistEdit) }));
    }
    if (event === "library-patch") {
      meEtag.current = undefined;
      setAccount((old) => ({
        ...old,
        library: { ...old.library, ...(data as Partial<Library>) },
      }));
    }
    if (event === "expired")
      api<Omit<Account, "library">>("me?lite=1")
        .then((data) => {
          if (!data.user) window.dispatchEvent(new Event("avren-session-ended"));
        })
        .catch(() => { /* EventSource will retry without interrupting local playback. */ });
  }
  const downloads = useDownloads(owner, unlocked, notify);
  async function refresh() {
    if (refreshing || !owner) return;
    manualSync.current = Date.now();
    window.dispatchEvent(new Event("avren-sync"));
    setRefreshing(true);
    const version = loadId.current;
    try {
      await pending.current?.saved;
      const tag = meEtag.current?.owner === owner ? meEtag.current.tag : undefined;
      const res = await apiMe(tag, AbortSignal.timeout(15000));
      if (version !== loadId.current) return;
      if (!res.notModified) {
        const data = res.data;
        if (res.etag && data.user) meEtag.current = { owner: data.user.id, tag: res.etag };
        if (data.user?.id !== owner) {
          localStorage.removeItem("avren-local-owner");
          location.reload();
          return;
        }
        if (offlineOwner) await load(data);
        else {
          localStorage.setItem("avren-local-expires", String(data.expires ?? 0));
          // A newer live event or save wins over an older HTTP snapshot.
          setAccount(previous => previous === account ? data : previous);
          invite(!!data.challengeInvite && page !== "stats");
        }
      }
      // Always reload the current view (Search, Suggestions, Artist, Album, Stats, etc.)
      // even when /api/me returned 304 Not Modified — matches pull-to-refresh in other apps!
      preloads.dispose();
      refreshFriends(n => n + 1);
      setRevision(n => n + 1);
      void downloads.refresh();
      window.dispatchEvent(new CustomEvent("avren-refresh", { detail: { page } }));
      notify(res.notModified ? "Refreshed" : "Library updated");
    } catch {
      // Still let the current view attempt a fresh reload on pull/click
      window.dispatchEvent(new CustomEvent("avren-refresh", { detail: { page } }));
      notify("Couldn’t refresh. Check your connection and try again.");
    } finally {
      setRefreshing(false);
    }
  }
  const music = usePlayer({
    userId: user?.id,
    username: user?.name,
    fileOwner: owner,
    library,
    candidates,
    ready: unlocked,
    incognito,
    remember: record,
    notify,
    findMusic: () => navigate("search"),
    receive,
  });
  const currentTrack = music.state.track;
  useEffect(() => {
    if (!unlocked || incognito || music.remote || !music.state.playing || music.buffering ||
        !music.sound.preload || music.sound.quality === "saver" || !currentTrack.id) return;
    // Wait for playback to settle so rapid skips do not start lookups.
    const timer = setTimeout(() => preloads.warmSheet(currentTrack, owner), 900);
    return () => clearTimeout(timer);
  }, [currentTrack, owner, unlocked, incognito, music.remote, music.state.playing,
    music.buffering, music.sound.preload, music.sound.quality, preloads]);
  // Search and release rows normally include Music play totals. Look up a
  // missing public video count only for the active song or an opened menu.
  const [views, setViews] = useState<Map<string, string>>(new Map());
  const subject = panel === "options" ? selected : music.state.track;
  const viewId = subject && design.plays === "Visible" && !subject.playCount &&
    !incognito && !/^(sv|au|dz|ar|lc)_/.test(subject.id) && /^[\w-]{11}$/.test(subject.id) &&
    (panel === "options" || music.state.playing || music.expanded) ? subject.id : "";
  useEffect(() => {
    if (hasLocalMetaBridge() || !viewId || views.has(viewId) || !navigator.onLine) return;
    const request = new AbortController();
    const timer = setTimeout(() => {
      void api<{ views?: number }>("views/" + viewId, undefined, request.signal)
        .then(({ views: count }) => {
          if (request.signal.aborted || count == null || !Number.isSafeInteger(count)) return;
          const formatted = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(count);
          setViews(old => new Map(old).set(viewId, formatted + (count === 1 ? " view" : " views")));
        }).catch(() => {});
    }, 450);
    return () => { clearTimeout(timer); request.abort(); };
  }, [viewId, views]);
  function playCount(t: Track) {
    return design.plays === "Visible" ? t.playCount ?? views.get(t.id) : undefined;
  }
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
    client,
    phoneSearch,
    closePhoneSearch,
    preloads,
    refresh,
    refreshing,
    revision,
    owner,
    ready,
    disconnected,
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
    design,
    customize,
    rowHeight: rowHeights[design.density],
    playCount,
    toast,
    notify,
    account,
    user,
    load,
    library,
    update,
    like,
    follow, following, directory, viewArtist, findingArtist, category, setCategory, likedIds, arrows, go,
    removeOne,removeLabel,undoRemove:undo?.owner===owner ? undoRemove : undefined,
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
    challengeInvite,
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
