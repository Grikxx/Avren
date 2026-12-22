import {
  Compass,
  Heart,
  History,
  House,
  Library,
  MessageCircle,
  Moon,
  Plus,
  Search,
  Settings2,
  Shield,
  Sun,
  UserRound,
  X,
  MonitorSpeaker,
  ListMusic,
} from "lucide-react";
import { useStudio } from "@/lib/studio";

export function Brand() {
  const { navigate } = useStudio();
  return (
    <button className="brand" onClick={() => navigate("home")}>
      <span className="bars" aria-hidden="true">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      Avren
    </button>
  );
}
const pages = [
  { id: "home", label: "Home", Icon: House },
  { id: "suggestions", label: "Suggestions", Icon: Compass },
  { id: "library", label: "Library", Icon: Library },
  { id: "history", label: "History", Icon: History },
  { id: "chat", label: "Chat", Icon: MessageCircle },
];
export function Navigation() {
  const { page, navigate, open, user, library, select, unread, music } =
    useStudio();
  const links = pages.map(({ id, label, Icon }) => (
    <button
      key={id}
      className={"nav-button " + (page === id ? "current" : "")}
      onClick={() => navigate(id)}
      aria-current={page === id ? "page" : undefined}
    >
      <Icon /> {label}
      {id === "chat" && (unread || !!music.jam.invitations.length) && (
        <i className="dot" />
      )}
    </button>
  ));
  return (
    <>
      <aside className="side">
        <Brand />
        <div className="rail">
          <nav>{links}</nav>
          <h3>
            Playlists
            <button
              title="New playlist"
              onClick={() => {
                select(null);
                open("new");
              }}
            >
              <Plus size={18} />
            </button>
          </h3>
          <nav>
            <button
              className={
                "nav-button mix-link " + (page === "liked" ? "current" : "")
              }
              onClick={() => navigate("liked")}
            >
              <span className="favorite">
                <Heart fill="currentColor" />
              </span>
              Liked Songs
            </button>
            {[...library.playlists]
              .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned))
              .map((p) => (
                <button
                  key={p.id}
                  className={
                    "nav-button mix-link " + (page === p.id ? "current" : "")
                  }
                  onClick={() => navigate(p.id)}
                >
                  {p.tracks.length ? (
                    <img src={p.tracks[0]!.coverUrl} alt="" />
                  ) : (
                    <ListMusic />
                  )}
                  <span>{p.name}</span>
                </button>
              ))}
          </nav>
        </div>
        <div className="side-end">
          {user?.admin && (
            <button className="nav-button" onClick={() => navigate("admin")}>
              <Shield />
              Admin
            </button>
          )}
          <button className="nav-button" onClick={() => open("settings")}>
            <Settings2 />
            Settings
          </button>
        </div>
      </aside>
      <nav className="tabs">{links}</nav>
    </>
  );
}
export function TopBar() {
  const {
    page,
    user,
    open,
    query,
    setQuery,
    navigate,
    theme,
    appearance,
    searchBox,
    logSearch,
    music,
    offlineOwner,
  } = useStudio();
  return (
    <header className="topbar">
      {page !== "search" && (
        <>
          <Brand />
          <h2 className="page-name">
            {pages.find((p) => p.id === page)?.label ??
              (page === "local"
                ? "Local files"
                : page === "admin"
                  ? "Admin"
                  : "Library")}
          </h2>
        </>
      )}
      {page === "search" ? (
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            logSearch();
            searchBox.current?.blur();
          }}
        >
          <Search size={18} />
          <input
            ref={searchBox}
            aria-label="Search music"
            type="text"
            placeholder="Search songs, artists, playlists or paste a link"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") navigate("home");
            }}
          />
          <button
            type="button"
            title="Close search"
            onClick={() => navigate("home")}
          >
            <X size={16} />
          </button>
        </form>
      ) : null}
      <div className="utilities">
        {page !== "search" && (
          <button
            title="Search (Ctrl K)"
            aria-label="Search"
            onClick={() => navigate("search")}
          >
            <Search />
          </button>
        )}
        <button
          className="theme-switch"
          onClick={() =>
            appearance(theme === "Midnight" ? "Paper" : "Midnight")
          }
          title="Toggle theme"
        >
          {theme === "Midnight" ? <Sun /> : <Moon />}
        </button>
        <button
          className={music.remote || music.jam.session ? "accent" : ""}
          title="Devices"
          onClick={() => open("devices")}
        >
          <MonitorSpeaker />
        </button>
        <button
          className="profile"
          title={user ? "Account settings" : "Sign in"}
          onClick={() => open(user ? "settings" : "account")}
        >
          {user ? (
            <span className="avatar">{user.name.slice(0, 1)}</span>
          ) : (
            <UserRound size={17} />
          )}
          <span>{user ? user.name : offlineOwner ? "Offline" : "Sign in"}</span>
        </button>
        <button
          className="mobile-settings"
          title="Settings"
          onClick={() => open("settings")}
        >
          <Settings2 />
        </button>
      </div>
    </header>
  );
}
