import {
  Compass, Heart, History, House, Library, MessageCircle, Palette, Plus,
  Search, Settings2, Shield, UserRound, X, MonitorSpeaker, Disc3, DiscAlbum, Podcast,
  Download, Users, ChevronLeft, ChevronRight, Import, Pin, AudioLines, ChartNoAxesColumn, RefreshCw,
} from "lucide-react";
import { useStudio } from "@/lib/studio";
import { isPlaylist } from "@/lib/catalog";
import { PlaylistArt } from "./artwork";

export function Brand() {
  const { navigate } = useStudio();
  return <button className="brand" onClick={()=>navigate("home")}>
    <span className="bars" aria-hidden="true"><i/><i/><i/><i/><i/></span>Avren
  </button>;
}

const main = [
  { id:"home", label:"Home", Icon:House },
  { id:"suggestions", label:"Suggestions", Icon:Compass },
  { id:"chat",label:"Chat",Icon:MessageCircle },
  { id:"stats",label:"Stats",Icon:ChartNoAxesColumn },
];
const collection = [
  { id:"library",label:"Library",Icon:Library },
  { id:"liked",label:"Liked Songs",Icon:Heart },
  { id:"artists",label:"Followed artists",Icon:Users },
  { id:"albums",label:"Albums",Icon:Disc3 },
  { id:"eps",label:"EPs",Icon:DiscAlbum },
  { id:"podcasts",label:"Podcasts",Icon:Podcast },
  { id:"downloads",label:"Downloads",Icon:Download },
  { id:"history",label:"History",Icon:History },
];
export function Navigation() {
  const { page, navigate, open, user, library, select, unread, music, importPlaylist, downloads, challengeInvite } = useStudio();
  const lists=library.playlists.filter(isPlaylist).sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned));
  function link({id,label,Icon}:typeof main[number]){
    const active=page===id;
    return <button key={id} className={"nav-button "+(active?"current":"")} aria-current={active?"page":undefined} aria-label={label} title={label} onClick={()=>navigate(id)}>
      <Icon/><span className="nav-name">{label}</span>
      {id==="chat" && (unread || !!music.jam.invitations.length) && <i className="dot"/>}
      {id==="stats" && challengeInvite && <i className="dot"/>}
      {id==="downloads" && downloads.progress && <i className="dot"/>}
    </button>;
  }
  return <>
    <aside className="side">
      <Brand/>
      <div className="rail">
        <nav aria-label="Explore">{main.map(link)}</nav>
        <h3>Your music</h3>
        <nav aria-label="Your music">{collection.map(link)}</nav>
        <h3>Playlists<span>
          <button title="Import a playlist" onClick={()=>importPlaylist()}><Import/></button>
          <button title="Create a playlist" onClick={()=>{ select(null);open("new"); }}><Plus/></button>
        </span></h3>
        <nav aria-label="Playlists">
          {!lists.length && <button className="nav-button start-list" onClick={()=>{select(null);open("new")}}><Plus/> Create playlist</button>}
          {lists.map(p=><button key={p.id} aria-current={page===p.id?"page":undefined} className={"nav-button mix-link "+(page===p.id?"current":"")} title={p.name} onClick={()=>navigate(p.id)}>
            <PlaylistArt entry={p}/><span>{p.name}</span>{p.pinned&&<Pin/>}
          </button>)}
        </nav>
      </div>
      <div className="side-end">
        {user?.admin && <button className="nav-button" onClick={()=>navigate("admin")}><Shield/>Admin</button>}
        <button className="nav-button" aria-label="Settings" onClick={()=>open("settings")}><Settings2/>Settings</button>
      </div>
    </aside>
    <nav className="tabs" aria-label="Navigation">{[main[0]!,main[1]!,collection[0]!,main[3]!,collection.find(item=>item.id==="history")!,main[2]!].map(link)}</nav>
  </>;
}

export function TopBar() {
  const {page,user,open,query,setQuery,navigate,searchBox,logSearch,music,offlineOwner,arrows,go,client,refresh,refreshing} = useStudio();
  const search=page==="search";
  function closeSearch(){ if(query){ setQuery("");searchBox.current?.focus(); }else if(arrows.back) go(-1);else navigate("home"); }
  return <header className={"topbar"+(search?" searching":"")}>
    {!search && <Brand/>}
    <div className="back-forward">
      <button title="Go back" disabled={!arrows.back} onClick={()=>go(-1)}><ChevronLeft/></button>
      <button title="Go forward" disabled={!arrows.forward} onClick={()=>go(1)}><ChevronRight/></button>
      {client === "desktop" && <button title="Reload" aria-label="Reload" disabled={refreshing} onClick={refresh}>
        <RefreshCw className={refreshing ? "buffering" : ""}/>
      </button>}
    </div>
    {search ? <form className="search" onSubmit={e=>{e.preventDefault();logSearch();searchBox.current?.blur()}}>
      <Search size={18}/>
      <input ref={searchBox} aria-label="Search music" type="text" placeholder="Songs, artists, albums or a link" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==="Escape")closeSearch()}}/>
      <button type="button" title={query?"Clear search":"Close search"} onClick={closeSearch}><X size={16}/></button>
    </form> :
    <button className="search search-trigger" title="Search (Ctrl K)" aria-label="Search" onClick={()=>navigate("search")}>
      <Search/><span>Search your music</span><kbd>Ctrl K</kbd>
    </button>}
    <div className="utilities">
      <button className={"top-jam"+(music.jam.session?" active":"")} title="Open Jam" onClick={()=>open(user?"jam":"account")}>
        <AudioLines/><span>{music.jam.session?"In a Jam":music.jam.invitations.length?"Jam invites":"Jam"}</span>
      </button>
      <button className="theme-switch" onClick={()=>open("customize")} title="Appearance">
        <Palette />
      </button>
      <button className={"devices "+(music.remote||music.jam.session?"accent":"")} title="Devices" onClick={()=>open("devices")}><MonitorSpeaker/></button>
      <button className="profile" title={user?"Account settings":"Sign in"} onClick={()=>open(user?"settings":"account")}>
        {user?<span className="avatar">{user.name.slice(0,1)}</span>:<UserRound size={17}/>}
        <span>{user?user.name:offlineOwner?"Offline":"Sign in"}</span>
      </button>
      <button className="mobile-settings" title="Settings" onClick={()=>open("settings")}><Settings2/></button>
    </div>
  </header>;
}
