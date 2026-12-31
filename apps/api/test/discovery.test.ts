import assert from "node:assert/strict";
import {test} from "node:test";
import { emptyLibrary, lead, tracks, type Library, type Track } from "../../web/lib/catalog";
import { rankCollections, type CollectionPick } from "../../web/lib/discover";
import { extendStation, interleave, matchesArtist, mixArtists, songStyle } from "../../web/lib/mixes";
import { adjacent, restore, snapshot } from "../../web/lib/playback";
import { taste } from "../../web/lib/recommend";
import { libraryStats, statistics } from "../../web/lib/statistics";
import type { Playback } from "../../web/lib/use-player";

const song = (artist:string, i:number):Track => ({
  ...lead, artist, title:"Track "+i, id:String(i).padStart(11,"0"),
});

test("artist mixes balance collabs, avoid duplicates and prefer explicit artist IDs", () => {
  const seed = {...song("Echo - Topic",1),title:"Open (feat. Lake)"};
  const artists = mixArtists(seed);
  assert.deepEqual(artists.map(x=>x.name),["Echo","Lake"]);
  const dup = {...song("Echo",6), title:"Track 2 (Official Audio)"};
  const pool = [seed,song("Echo",2),dup,song("Echo",3),song("Another",4),song("Lake",5)];
  assert.deepEqual(interleave(artists,pool,[seed]).map(t=>t.title),["Track 2","Track 5","Track 3"]);
  assert(!matchesArtist({...seed,artistId:"A"},{name:"Echo",id:"B"}));
  assert(matchesArtist({...seed,artistId:"A"},{name:"New name",id:"A"}));
  assert(songStyle(lead).moods.includes("Upbeat"));
  assert(songStyle(lead).genres.includes("Pop"));
  assert.deepEqual(songStyle(song("Echo",2),["JAZZ","mellow evenings"]),{moods:["Mellow"],genres:["Jazz"]});
});

test("station expansion stays bounded, excludes hidden and unrelated songs and honors sleep",()=>{
  const station={name:"Echo"};
  const order=Array.from({length:40},(_,i)=>song("Echo",i));
  const track=order.at(-1)!;
  const more=extendStation(station,order,track.id,[song("Lake",41),song("Echo",42),track,song("Echo",43)],
    {...emptyLibrary,hidden:[song("Echo",43)]})!;
  assert.equal(more.length,26);
  assert.equal(more.at(-1)!.title,"Track 42");
  assert.equal(new Set(more.map(t=>t.id)).size,more.length);
  assert.equal(extendStation(station,order,order[0]!.id,more,emptyLibrary),undefined);
  const state:Playback={queue:order,track,playing:true,position:0,speed:1,sleep:0,suggestions:false,volume:50,repeat:0,shuffle:false,station};
  assert.equal(adjacent(state,1,true), order[0]);
  assert.equal(adjacent({...state,sleep:-1},1,true), undefined);
  assert.equal(adjacent({...state,station:null},1,true), undefined);
  assert.equal(restore(snapshot(state))?.station?.name,"Echo");
});

test("EP and show recommendations never substitute song albums, saved items or repeat results",()=>{
  const library={...emptyLibrary,playlists:[{name:"Old",source:"saved",id:"list-123456789012",tracks:[]}]};
  const profile=taste(library);
  for (const kind of ["ep","podcast"] as const) {
    const pick:CollectionPick={kind,id:kind,title:"Fresh",subtitle:"Echo",coverUrl:lead.coverUrl};
    const groups=[{source:lead,items:[pick,pick,{...pick,id:"saved",title:"Old"}]}];
    assert.deepEqual(rankCollections(kind,library,profile,groups,[{...lead,album:"A",albumId:"A"}],1),[pick]);
  }
});

test("listening stats use calendar dates, previous periods, exact recorded time and expanded credits",()=>{
  const at=(day:number,hour=15,min=0)=>new Date(2026,2,day,hour,min).getTime();
  const a={...tracks[0]!,album:"One",artists:[{name:"Echo"},{name:"Lake"}]};
  const b=song("Lake",2);
  const library:Library={...emptyLibrary,history:[a,b],likes:[a],artists:["Echo"],
    listens:[
      {...a,at:at(12),seconds:10,feedback:"skipped",source:"station",jam:true},
      {...b,at:at(11,15,7),seconds:110,feedback:"completed"},
      {...b,at:at(11,15),seconds:90},
      {...a,at:at(10)},
      {...a,at:at(8),seconds:20},
    ]};
  const summary=statistics(library,{days:3,from:"",to:""},at(12,18));
  assert.deepEqual(summary.current,{count:4,timed:3,seconds:210});
  assert.equal(summary.previous.count,1);
  assert.equal(summary.median,90);
  assert.equal(summary.discoveries,1);
  assert.equal(summary.replays,3);
  assert.equal(summary.collaborations,2);
  assert.equal(summary.jam,1);
  assert.equal(summary.completed,1);
  assert.equal(summary.skipped,1);
  assert.equal(summary.rankings.Artists[0]?.label,"Lake");
  assert.equal(summary.rankings.Artists[0]?.count,4);
  assert.equal(summary.rankings.Albums.length,1);
  assert.equal(summary.streak,3);
  assert.equal(summary.bestStreak,3);
  assert.equal(summary.sessions,3);
  assert.equal(summary.longestSession,2);
  assert.equal(summary.longestRun,2);
  assert.equal(summary.heatmap.flat().reduce((n,c)=>n+c.count,0),4);
  assert.deepEqual(summary.timeline.map(p=>p.count),[1,2,1]);
  const custom=statistics(library,{days:-1,from:"2026-03-11",to:"2026-03-11"},at(12,18));
  assert.equal(custom.timeline.length,24);
  assert.equal(custom.timeline[15]?.count,2);
  assert.equal(custom.current.count,2);
  assert.equal(libraryStats(library).unplayed,0);
  assert.equal(statistics(emptyLibrary,{days:0,from:"",to:""}).current.count,0);
});

test("preloading follows shuffle, navigation history, repeat and sleep", async () => {
  const { upcomingTracks } = await import("../../web/lib/playback");
  const [a,b,c,d] = [1,2,3,4].map(i=>song("Lake",i)) as [Track,Track,Track,Track];
  const state: Playback = {track:a,queue:[a,b,c,d],playing:true,position:2,speed:1,sleep:0,
    volume:60,repeat:0,shuffle:false,suggestions:false};
  assert.deepEqual(upcomingTracks(state),{next:b,later:c,third:d});
  assert.deepEqual(upcomingTracks({...state,shuffle:true,order:[a.id,d.id,c.id,b.id]}),{next:d,later:c,third:b});
  assert.deepEqual(upcomingTracks({...state,trail:{past:[],future:[d.id,b.id]}}),{next:b,later:d,third:undefined});
  assert.deepEqual(upcomingTracks({...state,track:d,repeat:1}),{next:a,later:b,third:c});
  for (const change of [{track:d},{repeat:2 as const},{sleep:-1},{loop:[0,1] as [number,number]}])
    assert.deepEqual(upcomingTracks({...state,...change}),{});
});

test("artist mix uses verified credits when name search misses, and balances collaborators", async t => {
  // These fixtures exercise the self-hosted loopback resolver.
  Object.defineProperty(globalThis, "location", { configurable:true, value:{hostname:"localhost"} });
  t.after(() => { Reflect.deleteProperty(globalThis, "location"); });
  const { buildMix } = await import("../../web/lib/mixes");
  const id = "UC"+"Z".repeat(22);
  const seed = {...song("Echo",1),artists:[{name:"Echo",id},{name:"Lake"}]};
  const other = {...song("Echo",2),artistId:"UC"+"X".repeat(22)};
  const track = {...song("Echo",3),artistId:id};
  const collab = song("Lake",4);
  t.mock.method(globalThis,"fetch", async (path:string, request:RequestInit) => {
    const body = JSON.parse(String(request.body));
    if (path === "/api/artist") return Response.json({tracks:[track,seed]});
    return Response.json(body.query === "Lake" ? [collab] : [other]);
  });
  const result = await buildMix({mode:"artist",seed},emptyLibrary,[],new AbortController().signal);
  assert.deepEqual(result.map(t=>t.id), [track.id,collab.id]);
});

test("style mix uses playlist clues, spreads beyond the lead and removes hidden and duplicate recordings", async t => {
  // These fixtures exercise the self-hosted loopback resolver.
  Object.defineProperty(globalThis, "location", { configurable:true, value:{hostname:"localhost"} });
  t.after(() => { Reflect.deleteProperty(globalThis, "location"); });
  const { buildMix } = await import("../../web/lib/mixes");
  const seed = song("Echo",1);
  const similar = song("Lake",2);
  const hidden = song("Lake",3);
  const repeat = {...seed,id:"12345678901",title:seed.title+" (Official Audio)"};
  const library = {...emptyLibrary,playlists:[{id:"list-a",name:"Mellow Jazz",tracks:[seed]}],hidden:[hidden]};
  const requests:string[] = [];
  t.mock.method(globalThis,"fetch", async (path:string,request:RequestInit) => {
    if (path === "/api/related") return Response.json([repeat, song("Echo",4),seed]);
    if (path === "/api/search") {
      requests.push(JSON.parse(String(request.body)).query);
      return Response.json([similar,hidden]);
    }
    return Response.json([]);
  });
  const result = await buildMix({mode:"style",seed},library,[],new AbortController().signal);
  assert.deepEqual(requests,["Mellow Jazz songs"]);
  assert.equal(result[0]?.id,similar.id);
  assert(!result.some(t => [seed.id,repeat.id,hidden.id].includes(t.id)));
  assert(songStyle(tracks.find(t=>t.title==="Snooze")!).genres.includes("R&B"));
});
