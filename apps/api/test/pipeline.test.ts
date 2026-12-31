import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createHash } from "node:crypto";
import { musicEndpoint } from "../src/music-routes";
import { openAudio } from "../src/device-audio";
import { clientSyntheticId } from "../src/provider-ids";
import { emptyLibrary, tracks, type Track, type Library } from "../../web/lib/catalog";
import { groupSongs, rankSources, reattachSources, recordingKey, searchSongs, sourcesOf, splitVersions, withoutExcluded } from "../../web/lib/recordings";
import { ArtistDirectory, artistRecordings, mergeArtist, type ArtistPage } from "../../web/lib/artist-directory";
import { reciprocalRankFusion } from "../../web/lib/taste-brain";
import { moodMixes, moodTracks, rotationFor } from "../../web/lib/recommend";
import { fuzzySearchLibrary } from "../../web/lib/fuzzy-search";
import { readMixChoice, readMixes, rememberMix, saveMixChoice, persistMixes } from "../../web/lib/mix-cache";
import { catalogSignal, catalogStorageKey, setCatalogSession } from "../../web/lib/catalog-session";
import { fetchUnifiedSearch } from "../../web/lib/search-client";
import { deviceDeezerAlbum, deviceDeezerArtist } from "../../web/lib/device-deezer";
import { matchesProviderId } from "../../web/lib/device-meta";
import { fetchAudio } from "../../web/lib/audio-cache";

function override(t: TestContext, name: string, value: unknown) {
  const old = Object.getOwnPropertyDescriptor(globalThis,name);
  Object.defineProperty(globalThis,name,{configurable:true,value});
  t.after(() => {
    if (old) Object.defineProperty(globalThis,name,old);
    else Reflect.deleteProperty(globalThis,name);
  });
}

const yt: Track = { id:"VideoTone01", title:"Glass River", artist:"North Shore", duration:190,
  coverUrl:"/art/records.jpg", source:"youtube" };
const sv: Track = { ...yt, id:"sv_abcdefgh", title:"Glass River (Official Audio)", duration:191, source:"saavn" };
const file: Track = { ...yt, id:"file:test", source:undefined };
const live = { ...yt, id:"VideoTone02", title:"Glass River (Live)" };

test("Source arrival order preserves one library identity and prefers the ready copy", () => {
  for (const order of [[yt,sv,file],[yt,file,sv],[sv,yt,file],[sv,file,yt],[file,yt,sv],[file,sv,yt]]) {
    const groups = groupSongs(order, {}, [yt]);
    assert.equal(groups.length, 1);
    assert.equal(groups[0]!.id, yt.id);
    assert.deepEqual(sourcesOf(groups[0]!).map(t => t.id),[file.id,sv.id,yt.id]);
    assert.equal(rankSources(order, {prepared:yt.id})[0],yt);
  }
  const measured = new Map([[yt.id,30],[sv.id,125]]);
  assert.equal(rankSources([yt,sv],{starts:measured})[0],yt);
  measured.set(yt.id,Infinity);
  assert.equal(rankSources([yt,sv],{starts:measured})[0],sv);
  assert.equal(rankSources([sv,yt],{cached:new Set([yt.id])})[0],yt);
});

test("A pasted video stays pinned and queue serialization never leaks alternate sources", () => {
  const [group] = groupSongs([yt,sv,file]);
  const encoded = JSON.stringify([group]);
  assert(!encoded.includes(file.id) && !encoded.includes(sv.id));
  const restored = reattachSources(JSON.parse(encoded),[sv,file]);
  assert.equal(sourcesOf(restored[0]!).length,3);
  const match = searchSongs(undefined,[yt,sv],[file],"",{},yt.id).songs;
  assert.equal(match.length,1);
  assert.equal(match[0]!.requestedVideo,true);
  reattachSources(match,[file,sv]);
  assert.deepEqual(sourcesOf(match[0]!).map(t=>t.id),[yt.id]);
});

test("Keep editions, word order, Unicode marks, conflicting credits and unknown durations distinct", () => {
  const others = [live, { ...yt,id:"remix",title:yt.title+" (Remix)" }, { ...yt,id:"swap",title:"River Glass" },
    { ...yt,id:"short",duration:155 }, { ...yt,id:"unverified",duration:0 }];
  assert.equal(groupSongs([yt,...others]).length,6);
  assert.deepEqual(splitVersions([yt,live],"").versions,[live]);
  assert.equal(splitVersions([yt,live],"live").main.length,2);
  assert.notEqual(recordingKey({...yt,title:"दिन"}),recordingKey({...yt,title:"दीन"}));
  assert.equal(groupSongs([{...yt,artistId:"UC1"},{...sv,artistId:"UC2"}]).length,2);
  const fuzzy = fuzzySearchLibrary({...emptyLibrary,likes:[yt,sv]},"glsas shore");
  assert.equal(fuzzy.songs.length,1);
  assert.equal(sourcesOf(fuzzy.songs[0]!).length,2);
});

test("Deduplicate before fusion and apply hidden and muted filters across every copy", () => {
  const result = reciprocalRankFusion([{tracks:[yt,sv,live],label:"Local"},{tracks:[sv],label:"Related"}]);
  assert.equal(result.length,2);
  assert.equal(result[0]!.score,2/61*1.15);
  assert.equal(result[1]!.score,1/62);
  assert.deepEqual(withoutExcluded([result[0]!.track,live],[sv]),[live]);
  assert.equal(withoutExcluded([yt,sv],[],new Set(["north shore"])).length,0);
});

test("A name collision cannot import another person's music and every release remains searchable", () => {
  const a: ArtistPage = { name:yt.artist, aliases:["UC1"], tracks:[yt], albums:[
    { id:"a", title:"High Tide",coverUrl:"",year:"2024" },{ id:"b", title:"Low Tide",coverUrl:"",year:"2025" },
  ] };
  const b: ArtistPage = { name:a.name,aliases:["sv_1"],tracks:[sv],albums:[] };
  const stranger: ArtistPage = { ...b,aliases:["dz_2"],tracks:[{...live,title:"Something else"}] };
  assert.equal(mergeArtist(a,stranger),a);
  const directory = new ArtistDirectory("listener",true);
  const artist = directory.remember("UC1",mergeArtist(a,b));
  assert.equal(directory.resolve("sv_1"),"UC1");
  directory.remember("dz_2",stranger);
  assert(directory.ambiguous(a.name));
  const good = {...yt,artistId:"sv_1"};
  const wrong = {...live,artistId:"dz_2"};
  for (const query of ["High Tide","Low Tide",""]) {
    const result = artistRecordings(artist,{a:[good,wrong],b:[good]},directory,"UC1",query);
    assert.equal(result.main.length,1);
    assert.equal(result.versions.length,0);
  }
});

test("Every manual mood has a distinct query and can rank a matching local playlist offline", () => {
  assert.equal(moodMixes.length,28);
  assert.equal(new Set(moodMixes.map(m=>m.query)).size,moodMixes.length);
  assert.equal(new Set(moodMixes.map(m=>m.id)).size,moodMixes.length);
  for (const mix of moodMixes) {
    const library: Library = {...emptyLibrary,playlists:[{id:"p",name:mix.name,tracks:[yt]}]};
    assert.equal(moodTracks(mix,library,tracks)[0]?.id,yt.id,mix.name);
  }
  const morning = moodMixes.find(m=>m.id==="morning")!;
  const night = moodMixes.find(m=>m.id==="night")!;
  const at = (hours: number) => new Date(2026,6,11,hours,0).getTime();
  const library: Library = {...emptyLibrary,history:[yt,live],listens:[
    {...yt,at:at(6)}, {...live,at:at(23)}, {...yt,at:at(1),feedback:"skipped"},
  ]};
  assert.deepEqual(moodTracks(morning,library,[]),[yt]);
  assert.deepEqual(moodTracks(night,library,[]),[live]);
  assert.deepEqual(moodTracks(moodMixes.find(m=>m.id==="sad")!,library,[]),[]);
});

test("Final mix order and choice are owner-specific, bounded, private and stable until the next local day", t => {
  const storage = new Map<string,string>();
  override(t, "localStorage", {
    getItem: (k:string)=>storage.get(k),setItem:(k:string,v:string)=>storage.set(k,v),
  });
  const now = new Date(2026, 0, 10, 9).getTime();
  const day = rotationFor(now,false);
  const rows = rememberMix([], {slot:"happy",day,tracks:[{ ...sv,encUrl:"secret" } as Track,yt],fallback:false});
  saveMixChoice("a",false,"happy");
  persistMixes("a",false,rows);
  assert(!JSON.stringify([...storage]).includes("secret"));
  saveMixChoice("a",true,"sad");
  persistMixes("a",true,[]);
  assert.equal(readMixChoice("a",false),"happy");
  assert.equal(readMixChoice("b",false),"");
  assert.equal(readMixChoice("a",true),"");
  assert.deepEqual(readMixes("a",false,now)[0]?.tracks.map(t=>t.id),[sv.id,yt.id]);
  assert.deepEqual(readMixes("a",true,now),[]);
  assert.deepEqual(readMixes("b",false,now),[]);
  assert.deepEqual(readMixes("a",false,now+86400000),[]);
  let history = rows;
  for (let n=0;n<60;n++) history=rememberMix(history,{...rows[0]!,slot:String(n)});
  assert.equal(history.length,40);
  assert.equal(history[0]!.slot,"59");
});

test("Music routes cannot match account, sync or social endpoints", () => {
  for (const name of ["search","/search/all","/search/suggest?q=abc","artist","playlist","brain/feedback",
    "lyrics","views/abc","audio/abc","quality/abc","meta/fast-check","related","recommend/feed"])
    assert(musicEndpoint.test(name),name);
  for (const name of ["library","me","friends/search","jam","control","shares","messages","live"])
    assert(!musicEndpoint.test(name));
});

test("One search consumer can cancel without interrupting another and changing listener aborts pending work", async t => {
  override(t,"location",{hostname:"localhost"});
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release=resolve; });
  let requests = 0;
  t.mock.method(globalThis,"fetch",async (_url:string,init:RequestInit) => {
    requests++;
    await gate;
    init.signal?.throwIfAborted();
    return Response.json({songs:[yt],artists:[],albums:[],playlists:[],eps:[],podcasts:[]});
  });
  setCatalogSession("a",false);
  const previous = catalogSignal();
  const abort = new AbortController();
  const canceled = fetchUnifiedSearch("North Shore",abort.signal);
  const other = fetchUnifiedSearch("north  shore");
  abort.abort();
  await assert.rejects(canceled,{name:"AbortError"});
  release();
  assert.equal((await other).songs[0]?.id,yt.id);
  assert.equal(requests,1);
  await fetchUnifiedSearch("Shore North");
  assert.equal(requests,2);
  setCatalogSession("a",true);
  assert(previous.aborted);
  assert.equal(catalogStorageKey("songs"),undefined);
  await fetchUnifiedSearch("North Shore");
  assert.equal(requests,3);
  setCatalogSession("",false);
});

test("Device Deezer release paging follows the selected numeric ID, never a remote next URL", async t => {
  override(t,"location",{hostname:"playavren.vercel.app"});
  const raw = "741", id = clientSyntheticId("dz",raw);
  const legacy = "dz_"+createHash("sha256").update("dz:"+raw).digest("base64url").slice(0,8);
  assert(await matchesProviderId(legacy,raw));
  assert(!await matchesProviderId(legacy,"742"));
  const artist = {id:23,name:yt.artist};
  const album = {id:741,title:"High Tide",artist,record_type:"ep"};
  const song = {id:1,title:"First",duration:160,artist,album};
  const calls: string[] = [];
  t.mock.method(globalThis,"fetch",async (url:string) => {
    assert(url.startsWith("http://127.0.0.1:47643/__avren/meta/deezer/"));
    const path = new URL(url).pathname.split("deezer/")[1]!;
    calls.push(path);
    if (path==="artist/23") return Response.json(artist);
    if (path==="artist/23/top") return Response.json({data:[song]});
    if (path==="artist/23/albums") return Response.json({data:[album]});
    if (path==="album/741") return Response.json({...album,tracks:{data:[song],next:"https://invalid.example/"}});
    if (path==="album/741/tracks") return Response.json({data:[{...song,id:2,title:"Last"}]});
    return Response.json({data:[]});
  });
  const signal = new AbortController().signal;
  const page = await deviceDeezerArtist(artist.name,signal,clientSyntheticId("dz","23"),"23");
  assert.equal(page?.albums[0]?.id,id);
  const list = await deviceDeezerAlbum(id,raw,signal);
  assert.deepEqual(list.tracks.map(t=>t.title),["First","Last"]);
  assert.equal(list.kind,"ep");
  assert.equal(list.tracks[0]?.artistId,page?.aliases?.[0]);
  assert(calls.includes("album/741/tracks"));
  await assert.rejects(deviceDeezerAlbum(id,"742",signal));
});

test("Partial artist pages survive interruptions and truncated albums stay retryable", async t => {
  override(t, "location", {hostname:"playavren.vercel.app"});
  const artist = {id:42,name:"North Shore"};
  const album = {id:125,title:"Tide",artist};
  const signal = new AbortController().signal;
  let pages = 0;
  t.mock.method(globalThis,"fetch",async (url:string)=>{
    const target = new URL(url);
    if (target.pathname.endsWith("artist/42")) return Response.json(artist);
    if (target.pathname.endsWith("/albums")) {
      pages++;
      if (target.searchParams.get("index")==="0")
        return Response.json({data:[album],total:5,next:"https://invalid.example/"});
      assert.equal(target.searchParams.get("index"),"1");
      return Response.json({}, {status:503});
    }
    if (target.pathname.endsWith("album/125"))
      return Response.json({...album,tracks:{data:[{...album,duration:100}],total:2}});
    return Response.json({data:[]});
  });
  const profile = await deviceDeezerArtist(artist.name,signal,clientSyntheticId("dz","42"),"42");
  assert.equal(pages,2);
  assert.equal(profile?.albums[0]?.title,"Tide");
  assert.equal(profile?.partial,true);
  await assert.rejects(deviceDeezerAlbum(clientSyntheticId("dz","125"),"125",signal),/Incomplete/);
});

test("Matching media readers share one request and cancel independently within a listener session", async t => {
  override(t,"location",{hostname:"localhost"});
  const requests: AbortSignal[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve=>{release=resolve;});
  t.mock.method(globalThis,"fetch",async (_url:string, init:RequestInit)=>{
    const signal = init.signal!;
    requests.push(signal);
    await gate;
    signal.throwIfAborted();
    return new Response("tone",{status:206,headers:{"Content-Type":"audio/wav","Content-Range":"bytes 0-3/4"}});
  });
  setCatalogSession("a",false);
  const prefetch = new AbortController(), save = new AbortController();
  const first = fetchAudio("a",yt.id,"auto",prefetch.signal,true);
  const second = fetchAudio("a",yt.id,"auto",save.signal);
  const different = fetchAudio("a",yt.id,"high",save.signal);
  const other = fetchAudio("b",yt.id,"auto",save.signal);
  const pinned = fetchAudio("a",yt.id,"auto",save.signal,false,{skipSource:"saavn"});
  await Promise.resolve();
  assert.equal(requests.length,4);
  prefetch.abort();
  await assert.rejects(first,{name:"AbortError"});
  assert(!requests[0]!.aborted);
  const canceled = Promise.all([second,different,other,pinned].map(p=>assert.rejects(p,{name:"AbortError"})));
  setCatalogSession("a",true);
  await canceled;
  assert(requests.every(s=>s.aborted));
  release();
  const fresh = await fetchAudio("a",yt.id,"auto",save.signal);
  assert.equal(requests.length,5);
  assert.equal(fresh.file.size,4);
  setCatalogSession("",false);
});

test("Only matching full and partial audio responses reach the decoder", async () => {
  const get = (range:string|undefined,status:number,span="",length="10") =>
    openAudio(new URL("https://fixture.invalid/audio"),"GET",range,new AbortController().signal,
      async () => new Response("1234567890",{status,headers:{
        "Content-Type":"audio/mp4","Content-Length":length,"Content-Range":span,
      }}));
  assert.equal((await get("bytes=10-19",206,"bytes 10-19/100")).status,206);
  assert.equal((await get("bytes=-10",206,"bytes 90-99/100")).status,206);
  assert.equal((await get("bytes=0-",200)).status,200);
  await assert.rejects(get("bytes=10-",200));
  await assert.rejects(get("bytes=10-19",206));
  await assert.rejects(get("bytes=10-19",206,"bytes 11-20/100"));
  await assert.rejects(get("bytes=10-19",206,"bytes 10-19/19"));
  await assert.rejects(get("bytes=10-19",206,"bytes 10-19/100","8"));
  await assert.rejects(get("bytes=-10",206,"bytes 90-99/*"));
  await assert.rejects(get(undefined,206,"bytes 0-9/100"));
});
