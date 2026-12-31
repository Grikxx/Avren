// Exercise the Android-only shell against the exported bundle using real
// Chromium touch events, a controlled account, and local test streams.
const assert = require("node:assert/strict");
const { musicEndpoint } = require("../apps/api/dist/music-routes.js");
const { chromium } = require("playwright-core");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { readFile } = require("node:fs/promises");
const { extname, resolve } = require("node:path");

const songs = [
  ["Borderline", "Tame Impala", "rush"],
  ["Espresso", "Sabrina Carpenter", "short"],
  ["Save Your Tears", "The Weeknd", "hours"],
  ["Pink + White", "Frank Ocean", "blonde"],
  ["Snooze", "SZA", "sos"],
  ["As It Was", "Harry Styles", "house"],
].map(([title,artist,cover], i) => ({
  title,artist,coverUrl:"/art/"+cover+".jpg",id:"1234567890"+i,duration:180,
}));
const library = {history:songs,likes:[songs[2]],playlists:[]};
const owner = "a".repeat(43);
const tone = Buffer.alloc(44 + 180 * 16000);
tone.write("RIFF");
tone.writeUInt32LE(tone.length - 8, 4);
tone.write("WAVEfmt ", 8);
tone.writeUInt32LE(16, 16);
tone.writeUInt16LE(1, 20);
tone.writeUInt16LE(1, 22);
tone.writeUInt32LE(8000, 24);
tone.writeUInt32LE(16000, 28);
tone.writeUInt16LE(2, 32);
tone.writeUInt16LE(16, 34);
tone.write("data", 36);
tone.writeUInt32LE(tone.length - 44, 40);
for (let i=44;i<tone.length;i+=2) tone.writeInt16LE(Math.round(1200*Math.sin(i*.14)),i);

const types = {".html":"text/html",".js":"text/javascript",".css":"text/css",
  ".png":"image/png",".jpg":"image/jpeg",".woff2":"font/woff2",".svg":"image/svg+xml"};
const root = resolve(__dirname, "../apps/web/out");
const server = createServer(async (req, res) => {
  if (req.url.startsWith("/api/live?")) {
    res.writeHead(200, {"Content-Type":"text/event-stream"});
    res.write(": ready\n\n");
    return;
  }
  const file = resolve(root, "." + (req.url === "/" ? "/index.html" : req.url.split("?")[0]));
  try {
    if (!file.startsWith(root+"/")) throw Error();
    const body = await readFile(file);
    res.writeHead(200,{"content-type":types[extname(file)] || "text/plain"}).end(body);
  } catch { res.writeHead(404).end(); }
});

async function run() {
  const browser = await chromium.launch({executablePath:process.env.CHROME_BIN});
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const local = "http://127.0.0.1:"+server.address().port;
  const page = await browser.newPage({
    viewport:{width:390,height:815},isMobile:true,hasTouch:true,
    userAgent:"Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/135.0.0.0 Mobile AvrenLocal/2 AvrenPlayback/1",
  });
  const log = [], problems = [], edits = [], lyricLookups = [], sessions = [];
  const button = (name) => page.getByRole("button",{name,exact:true});
  const mini = page.locator(".phone-mini");
  const transport = (action,position) => page.evaluate(detail =>
    window.dispatchEvent(new CustomEvent("avren-transport",{detail})),{action,position});
  async function resumeAfterIdle() {
    const index = await page.evaluate(()=>window.decks.findIndex(a=>!a.paused));
    await transport("pause");
    await mini.getByRole("button",{name:"Play",exact:true}).waitFor();
    const sent = sessions.length;
    const before = await page.evaluate(index => {
      const audio = window.decks[index];
      // A retained WebView can leave play() pending without firing any event.
      audio.play = () => new Promise(()=>{});
      setTimeout(() => { delete audio.play; },500);
      const now = Date.now;
      Date.now = () => now() + 5 * 60000;
      try {
        const missed = window.dispatchEvent(new CustomEvent("avren-transport",{cancelable:true,detail:{action:"play"}}));
        if (missed) throw new Error("No acknowledgement for notification Play");
        audio.dispatchEvent(new Event("canplay"));
        audio.dispatchEvent(new Event("playing"));
      } finally { Date.now = now; }
      return audio.currentTime;
    }, index);
    await page.waitForTimeout(250);
    const wake = sessions.slice(sent).filter(s=>s.playing);
    assert(wake.length && wake.every(s=>s.buffering),"A stalled decoder must stay buffering after Play");
    await page.waitForFunction(at=>window.decks.some(a=>!a.paused && !a.seeking &&
      a.currentTime>at+.3),before);
  }
  async function frozenResume() {
    const index = await page.evaluate(()=>window.decks.findIndex(a=>!a.paused));
    const issue = (action,commandId,progress,trackId=songs[1].id) => page.evaluate(detail =>
      !window.dispatchEvent(new CustomEvent("avren-transport",{cancelable:true,detail})),
      {action,commandId,trackId,progress});
    assert(await issue("pause",1));
    await mini.getByRole("button",{name:"Play",exact:true}).waitFor();
    await page.waitForTimeout(100);
    const paused = sessions.findLast(s=>s.commandId===1);
    assert(paused && !paused.playing && paused.progress>0);
    assert(!await issue("play",2,0,songs[0].id),"Reject a stale track");
    await page.evaluate(index=>{
      const a = window.decks[index];
      window.playCalls = 0;
      // A WebView can resolve play() and fire events with no clock movement.
      a.play = async () => {
        window.playCalls++;
        Object.defineProperty(a,"paused",{configurable:true,value:false});
        for (const event of ["playing","timeupdate","timeupdate"]) a.dispatchEvent(new Event(event));
      };
    },index);
    assert(await issue("play",2));
    assert(await issue("play",2));
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(()=>window.playCalls),1,"Duplicate Play receipt");
    const stalled = sessions.filter(s=>s.commandId===2);
    assert(stalled.length && stalled.every(s=>s.playing && s.buffering && s.progress===paused.progress),
      "A frozen clock cannot confirm a start");
    assert(await issue("timeout",3,paused.progress));
    await page.evaluate(index=>{
      const a = window.decks[index];
      delete a.paused;
      delete a.play;
      a.dispatchEvent(new Event("timeupdate"));
    },index);
    assert(await issue("play",2));
    await mini.getByRole("button",{name:"Play",exact:true}).waitFor();
    assert(await page.evaluate(()=>window.decks.every(a=>a.paused)),"Ignore delayed Play after timeout");
    const before = await page.evaluate(i=>window.decks[i].currentTime,index);
    const confirmation = page.waitForRequest(request=>{
      if (!request.url().endsWith("/__avren/session")) return false;
      const s = JSON.parse(decodeURIComponent(request.headers()["x-avren-session"]));
      return s.commandId===4 && s.playing && !s.buffering && s.progress>paused.progress;
    });
    assert(await issue("play",4));
    await Promise.all([confirmation, page.waitForFunction(at=>window.decks.some(a=>!a.paused && a.currentTime>at+.4),before)]);
  }
  const shot = async name => {
    if (process.env.AVREN_SCREENSHOTS) {
      await page.waitForTimeout(400);
      await page.screenshot({path:resolve(process.env.AVREN_SCREENSHOTS,name+".png")});
    }
  };
  const client = await page.context().newCDPSession(page);
  async function swipe(x,y,dx,dy) {
    const send = (type, points) => client.send("Input.dispatchTouchEvent",{type,touchPoints:points});
    await send("touchStart",[{x,y}]);
    for (let i=1;i<=8;i++)
      await send("touchMove",[{x:x+dx*i/8,y:y+dy*i/8}]);
    await send("touchEnd",[]);
    await page.waitForTimeout(650);
  }
  const visible = (text) => mini.getByText(text,{exact:true}).waitFor();
  page.setDefaultTimeout(6500);
  page.on("pageerror",e => problems.push(String(e)));
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.setProperty("--sat","32px");
      document.documentElement.style.setProperty("--sab","24px");
    });
    window.decks = [];
    window.Audio = class extends Audio { constructor(){super();window.decks.push(this);} };
  });
  await page.route("**/api/**", r => {
    const path = new URL(r.request().url()).pathname.slice(5);
    log.push(path);
    const data = r.request().postDataJSON();
    if (path==="me") return r.fulfill({json:{
      user:{id:owner,name:"Avery",admin:false},library,registration:true,
      expires:Date.now()+86400000,notice:"",
    }});
    if (path==="live") return r.continue();
    if (path==="challenges" || path==="comparisons") return r.fulfill({json:[]});
    if (path==="library") {
      if (data.listenEdit) {
        edits.push(data);
        if (edits.length===1) return r.fulfill({status:503,json:{error:"Server unavailable"}});
        return r.fulfill({json:{ok:true}});
      }
      return r.fulfill({json:Object.assign(library,data)});
    }
    if (musicEndpoint.test(path)) problems.push("Hosted music call " + path);
    return r.fulfill({json:{}});
  });
  await page.route("**/__avren/**", r => {
    const url = new URL(r.request().url());
    log.push(url.pathname);
    if (url.pathname==="/__avren/session")
      sessions.push(JSON.parse(decodeURIComponent(r.request().headers()["x-avren-session"])));
    if (["/__avren/session","/__avren/bars"].includes(url.pathname)) return r.fulfill({body:""});
    if (url.pathname==="/__avren/meta/lyrics") {
      const trackName=url.searchParams.get("track_name");
      lyricLookups.push(trackName);
      if (trackName !== "Borderline") return r.fulfill({status:503,json:{}});
      return r.fulfill({json:[{id:1,trackName,artistName:"Tame Impala",duration:180,
        syncedLyrics:"[00:00.00] Preloaded line\n[00:06.00] Second line"}]});
    }
    if (url.pathname.startsWith("/__avren/meta/")) {
      const params = url.searchParams;
      if (params.get("__call") === "search.getResults" && params.get("q") === "album")
        return r.fulfill({json:{results:songs.map(t=>({id:t.id, title:t.title, primary_artists:t.artist, duration:t.duration}))}});
      return r.fulfill({status:503,json:{}});
    }
    if (url.pathname.includes("/quality/")) return r.fulfill({json:{rates:{},flac:false}});
    const start = Number(r.request().headers().range?.match(/bytes=(\d+)/)?.[1]||0);
    return r.fulfill({status:206,contentType:"audio/wav",
      headers:{"Accept-Ranges":"bytes","Content-Range":"bytes "+start+"-"+(tone.length-1)+"/"+tone.length},
      body:tone.subarray(start)});
  });
  async function earlyNext() {
    library.history = ["First tone","Second tone"].map((title,i)=>({
      ...songs[i],title,artist:"Test ensemble",id:"NextTest00"+i,
    }));
    library.listens = [];
    await page.evaluate(()=>localStorage.setItem("avren-sound",JSON.stringify({cache:true,preload:true})));
    const paths = [];
    let release;
    const held = new Promise(resolve=>{release=resolve;});
    const route = "**/__avren/audio/NextTest001**";
    await page.route(route,async r=>{
      paths.push(r.request().resourceType());
      await held;
      await r.fallback();
    });
    try {
      await page.reload();
      await button("Home").tap();
      const started = page.waitForRequest(route);
      await button("Play First tone").first().tap();
      await started;
      await transport("next");
      await visible("Second tone");
      await page.waitForTimeout(850);
      release();
      await page.waitForFunction(()=>window.decks.some(a=>a.src.startsWith("blob:") && !a.paused && a.currentTime>.3));
      assert.deepEqual(paths,["fetch"],"Early Next must reuse the pending preload");
      await transport("pause");
    } finally {
      release();
      await page.unroute(route);
    }
    console.log("Next reused one pending media read after a delayed response.");
  }
  async function artistScreens() {
    const name = "North Shore Ensemble with a Very Long Artist Name";
    let releaseLookups = 0;
    let unblock;
    const albums = new Promise(resolve => { unblock = resolve; });
    const artist = {id:"345",title:name,type:"artist",image:"https://c.saavncdn.com/artist-150x150.jpg"};
    const track = {id:"xyz123",title:"Sunrise",primary_artists:name,primary_artists_id:artist.id,duration:175};
    const apiBefore = log.length;
    await page.route("https://c.saavncdn.com/**", r => r.fulfill({
      path:resolve(root,"art/short.jpg"), contentType:"image/jpeg",
    }));
    await page.route("**/__avren/meta/**", async r => {
      const query = new URL(r.request().url()).searchParams;
      const call = query.get("__call");
      if (call === "autocomplete.get") return r.fulfill({json:{topquery:{data:[artist]}}});
      if (call === "search.getResults") return r.fulfill({json:{results:[track]}});
      if (call === "search.getAlbumResults") await albums;
      if (call === "artist.getArtistPageDetails") {
        assert.equal(query.get("artistId"),artist.id);
        return r.fulfill({json:{artistId:artist.id,name,image:artist.image,topSongs:[track],topAlbums:[
          {id:"9000",title:"The First Release",primary_artists_id:artist.id,numSongs:5,image:artist.image},
        ]}});
      }
      if (call === "content.getAlbumDetails") {
        releaseLookups++;
        return r.fulfill({json:{songs:[track, {...track, id:"xyz124",title:"Sunset"}]}});
      }
      return r.fulfill({json:{}});
    });
    await page.evaluate(owner => {
      localStorage.setItem("avren-private-"+owner, "true");
      localStorage.setItem("avren-theme","Paper");
    },owner);
    await page.reload();
    await button("Search").tap();
    await page.getByLabel("Search music").fill("North Shore");
    const result = page.locator(".phone-lookup .top-result-art.artist");
    await result.waitFor({timeout:3000});
    // Fast metadata must be usable before the slow album query finishes.
    await result.tap();
    unblock();
    const main = page.locator("main");
    await main.getByRole("heading",{name,exact:true}).waitFor();
    const profile = page.url();
    assert.match(profile, /#artist-sv_/);
    for (const width of [390,320]) {
      await page.setViewportSize({width,height:width===390?815:644});
      await main.locator(".artist-head img").first().evaluate(img => img.decode());
      assert.match(await main.locator(".artist-head img").first().getAttribute("src"), /500x500/);
      await shot("artist"+width);
      await button("All music").tap();
      const list = main.locator(".artist-music");
      await list.getByText("2 songs",{exact:true}).waitFor();
      assert(await main.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      assert(await page.evaluate(() => window.decks.every(a => a.paused)));
      await shot("all-music"+width);
      await list.getByLabel("Search artist music").fill("Sunset");
      await list.getByText("1 song",{exact:true}).waitFor();
      await list.locator(".artist-links button").tap();
      await main.getByRole("heading",{name,exact:true}).waitFor();
      assert.equal(page.url(),profile);
    }
    assert.equal(releaseLookups,1);
    assert(!log.slice(apiBefore).some(path=>["artist","playlist","search/all"].includes(path)));
    assert(!await page.evaluate(() => Object.entries(localStorage).some(([k,v]) =>
      /avren-(hs|raw-ids|canon|artist-hints)/.test(k) && /north shore|xyz123|9000/i.test(k+v))));
    console.log("Android private search, progressive results and artist pages passed at 320 and 390 px.");
  }
  try {
    if (process.argv.includes("--preload")) {
      await page.goto(local);
      await earlyNext();
      assert.deepEqual(problems,[]);
      return;
    }
    if (process.argv.includes("--pipeline")) {
      await require("./check-pipeline.cjs")(browser, local, tone);
      return;
    }
    if (process.argv.includes("--artists")) {
      await page.goto(local);
      await button("Search").waitFor();
      await artistScreens();
      assert.deepEqual(problems,[]);
      return;
    }
    await require("./check-pipeline.cjs")(browser, local, tone);
    await require("./check-youtube.cjs")(browser, local, tone);
    await page.goto(local);
    await button("Play Borderline").first().waitFor();
    assert.equal(await page.locator(".back-forward,.side,.tabs,.phone-mini").count(),0);
    assert(await page.locator(".phone-tabs").evaluate(el =>
      el.getBoundingClientRect().bottom === innerHeight &&
      el.querySelector("button").getBoundingClientRect().bottom <= innerHeight - 24));
    await shot("home");
    // Cross the snap midpoint even when the host delivers a slow swipe.
    await swipe(292,155,-225,3);
    assert(await page.locator(".phone-highlights").evaluate(e=>e.scrollLeft>200));
    assert.equal(await page.locator(".phone-tabs [aria-current]").innerText(),"Home");
    await button("Play Borderline").first().tap();
    await visible("Borderline");
    assert.equal(log.includes("lyrics"),false);
    // The current song and three upcoming songs are saved asynchronously.
    await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime > 0.1));
    const cached = await page.evaluate(async owner => {
      const db = await new Promise(resolve => {
        const req=indexedDB.open("avren-copies-"+owner);
        req.onsuccess=()=>resolve(req.result);
      });
      const until = performance.now() + 8000;
      let keys;
      do {
        keys = await new Promise(resolve => {
        const req=db.transaction("audio").objectStore("audio").getAllKeys();
        req.onsuccess=()=>resolve(req.result);
      });
        if (keys.length >= 4) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      } while (performance.now() < until);
      db.close();
      return keys;
    },owner);
    assert.deepEqual(cached,songs.slice(0,4).map(t=>t.id));
    await page.waitForFunction(owner=>localStorage.getItem("avren-lyric-cache-"+owner)?.includes("Preloaded line"),owner);
    assert.deepEqual(lyricLookups,["Borderline"]);
    assert(!log.includes("lyrics"));
    assert(log.includes("/__avren/session"));
    const loaded = log.filter(s=>s.includes("/audio/")).length;
    assert(log.includes("/__avren/audio/"+songs[1].id) && log.includes("/__avren/audio/"+songs[2].id));
    await shot("mini");
    // Lose a running media resource. Recover the same timestamp from the
    // finished copy without issuing another stream request.
    const breakStream = () => page.evaluate(() => {
      const active = window.decks.find(a => !a.paused);
      const at = active.currentTime;
      active.src = "data:audio/wav;base64,AA==";
      void active.play().catch(()=>{});
      return at;
    });
    const beforeDrop = await breakStream();
    await page.waitForFunction(at=>window.decks.some(a=>!a.paused && a.src.startsWith("blob:") &&
      a.currentTime>at+.08),beforeDrop);
    assert.equal(log.filter(s=>s.includes("/audio/")).length, loaded);
    const box=await mini.boundingBox(), y=box.y+25;
    await button("Next").tap();
    await visible("Espresso");
    await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime>.15 && a.src.startsWith("blob:")));
    await button("Next").tap();
    await visible("Save Your Tears");
    await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime>.15 && a.src.startsWith("blob:")));
    assert.equal(log.filter(s=>s.includes("/audio/") && s.endsWith("2")).length,1);
    assert(loaded>=3);
    await button("Previous").tap();
    await visible("Espresso");
    await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime>1.2));
    assert(lyricLookups.includes("Espresso"));
    assert(!log.includes("lyrics"),"A background miss must not fall back to the API");
    // Idle resume can reset the decoder offline without losing the local file.
    await page.evaluate(()=>Object.defineProperty(navigator,"onLine",{configurable:true,value:false}));
    const localURL = await page.evaluate(()=>window.decks.find(a=>!a.paused).src);
    assert(localURL.startsWith("blob:"));
    const localRequests = () => log.filter(s=>s==="/__avren/audio/"+songs[1].id).length;
    const beforeResume = localRequests();
    await resumeAfterIdle();
    await frozenResume();
    assert.equal(await page.evaluate(()=>window.decks.find(a=>!a.paused).src),localURL);
    assert.equal(localRequests(), beforeResume);
    // A dropped stream while temporarily offline resumes on reconnect.
    const beforeDisconnect = await breakStream();
    await page.waitForFunction(()=>window.decks.some(a=>a.error));
    await page.evaluate(()=>{
      delete navigator.onLine;
      window.dispatchEvent(new Event("online"));
    });
    await page.waitForFunction(at=>window.decks.some(a=>!a.paused && a.src.includes("refresh=1") &&
      a.currentTime>at+.08),beforeDisconnect);
    await visible("Espresso");
    for (const action of ["toggle","toggle","pause","play"]) {
      const paused = await button("Play").isVisible();
      await transport(action);
      const nextPaused = action === "toggle" ? !paused : action === "pause";
      await button(nextPaused ? "Play" : "Pause").waitFor();
      await page.waitForFunction(paused => window.decks.every(a=>a.paused) === paused, nextPaused);
      if (!nextPaused) {
        const time = await page.evaluate(()=>window.decks.find(a=>!a.paused).currentTime);
        await page.waitForFunction(time=>window.decks.some(a=>!a.paused && a.currentTime>time+.1), time);
      }
    }
    await swipe(120,y,0,-138);
    const full=page.locator(".phone-full");
    await full.waitFor();
    await shot("player");
    const seek = full.getByRole("slider",{name:"Seek"});
    const range = await seek.boundingBox();
    await seek.tap({position:{x:range.width*.4,y:range.height/2}});
    await page.waitForFunction(()=>Number(document.querySelector(".phone-full input[type=range]").value)>65);
    await seek.tap({position:{x:1,y:range.height/2}});
    await page.waitForFunction(()=>Number(document.querySelector(".phone-full input[type=range]").value)<3);
    await swipe(88,246,177,1);
    await full.getByRole("heading",{name:"Borderline"}).waitFor();
    await button("Lyrics").tap();
    await page.getByText("Preloaded line").waitFor();
    assert.equal(log.filter(s=>s==="lyrics").length,0);
    assert.equal(lyricLookups.filter(t=>t==="Borderline").length,1);
    await shot("lyrics");
    async function back() {
      assert(await page.evaluate(()=>!window.dispatchEvent(new Event("avren-back",{cancelable:true}))));
    }
    await back();
    await page.locator("dialog[open]").waitFor({state:"hidden"});
    await swipe(180,310,0,145);
    await full.waitFor({state:"hidden"});
    await button("Library").tap();
    await shot("library");
    library.likes.push(songs[0],...Array.from({length:120},(_,i)=>({
      ...songs[0],id:"98765432"+String(i).padStart(3,"0"),title:"Library track "+i,
    })));
    const calls = log.filter(s=>s==="me").length;
    await swipe(150,355,0,160);
    await page.getByText("Library updated").waitFor();
    assert.equal(log.filter(s=>s==="me").length,calls+1);
    assert(await page.evaluate(()=>window.decks.some(a=>!a.paused)));
    await page.locator(".library-shortcuts").getByText("Liked Songs").tap();
    await page.locator("main").getByText("Borderline",{exact:true}).waitFor();
    const list = page.locator("main .song-list.continuous");
    await list.waitFor();
    await page.locator("main").evaluate(el=>el.scrollTo(0,el.scrollHeight));
    await list.getByText("Library track 119",{exact:true}).waitFor();
    assert(await list.locator("[role=listitem]").count()<60);
    await page.locator("main").evaluate(el=>el.scrollTo(0,0));
    await list.getByText("Borderline",{exact:true}).waitFor();
    await button("Discover").tap();
    await shot("discover");
    const original = await mini.locator("b").first().textContent();
    const variants = new Set();
    for (const name of ["Gym","Morning","Afternoon","Night","Happy","Sad","Calm"]) {
      await button(name).tap();
      await page.getByRole("heading",{name:name+" mix",exact:true}).waitFor();
      await page.locator(".discovery .song-list .labels b").first().waitFor();
      assert.equal(await button(name).getAttribute("aria-pressed"),"true");
      assert.equal(await mini.locator("b").first().textContent(),original);
      variants.add((await page.locator(".discovery .song-list .labels b").allTextContents()).join("|"));
      if (name==="Gym") await shot("gym");
    }
    assert.equal(variants.size,7,"Local-only moods must have distinct picks");
    await button("For you").tap();
    const lookups=log.filter(s=>s==="related").length;
    const picks = await page.locator(".discovery .song-list .labels b").allTextContents();
    assert(picks.length > 0);
    for (let i=0; i<3; i++) {
      await button("Home").tap();
      await button("Discover").tap();
      await page.waitForTimeout(180);
      assert.deepEqual(await page.locator(".discovery .song-list .labels b").allTextContents(),picks);
    }
    assert.equal(log.filter(s=>s==="related").length,lookups);
    await swipe(285,220,-158,1);
    await page.getByRole("heading",{name:"Your library"}).waitFor();
    await page.locator(".phone-tabs").getByRole("button", {name:"Stats"}).tap();
    await page.getByRole("heading",{name:"Listening stats"}).waitFor();
    await shot("stats");
    // Rapid tab changes reuse the chart and restore the outgoing scroll
    // position. The long list itself must never receive a snap-back transform.
    await page.evaluate(() => {
      window.statsTab = document.querySelector(".listening-stats");
      document.querySelector("main").scrollTop = 85;
    });
    for (const name of ["Home", "Discover", "Library", "Stats"]) {
      await page.locator(".phone-tabs").getByRole("button",{name,exact:true}).tap();
      assert.equal(await page.locator(".phone-tabs [aria-current]").innerText(),name);
      assert(await page.locator("main").evaluate(main =>
        main.getAnimations().length <= 1 && !main.firstElementChild.getAnimations().length));
    }
    assert(await page.evaluate(() => window.statsTab === document.querySelector(".listening-stats")
      && document.querySelector("main").scrollTop === 85));
    const recap=page.getByRole("dialog",{name:"Listening recap"});
    await button("Listening recap").tap();
    await recap.getByText("No plays in this period").waitFor();
    await back();
    await recap.waitFor({state:"hidden"});
    assert.equal(await page.locator(".phone-tabs").getByText("Search").count(),0);
    const beforeSearch=page.url();
    await button("Search").tap();
    assert.equal(beforeSearch,page.url());
    await shot("search");
    await page.getByLabel("Search music").fill("album");
    await button("Options for Espresso").first().tap();
    await shot("options");
    await page.waitForFunction(()=>!document.querySelector("dialog[open]")?.getAnimations().length);
    const grip=await page.locator(".phone-grip").boundingBox();
    await swipe(170,grip.y+9,0,126);
    await page.locator("dialog[open]").waitFor({state:"hidden"});
    await back();
    await page.locator(".phone-lookup").waitFor({state:"hidden"});
    await page.getByRole("heading",{name:"Listening stats"}).waitFor();
    for(const [width,height] of [[320,601],[360,738],[780,350]]) {
      await page.setViewportSize({width,height});
      await button("Home").tap();
      const overlaps = await mini.evaluate(el=>{
        const app = el.closest(".android"), original = app.className;
        const bar = el.querySelector(".mini-progress");
        const bottom = selector => el.querySelector(selector).getBoundingClientRect().bottom;
        const bad = [];
        for (const player of ["classic","floating","compact","studio"])
          for (const seek of ["line","wave","bold","bars","dots"]) {
            app.className = original.replace(/player-\w+/,"player-"+player).replace(/seek-\w+/,"seek-"+seek);
            const controls = Math.max(bottom(".mini-open img"),bottom(".mini-toggle"),bottom(".mini-open span"));
            if (controls > bar.getBoundingClientRect().top ||
                bottom(".mini-track") > el.getBoundingClientRect().bottom) bad.push([player,seek]);
          }
        app.className = original;
        return bad;
      });
      assert.deepEqual(overlaps,[], "Mini-player seek area is separate from controls at "+width+"px");
      await shot("home"+width);
      assert(await page.locator("main").evaluate(e=>e.scrollWidth===e.clientWidth));
      await button("Now playing").tap();
      await shot("full"+width);
      await full.waitFor();
      await page.waitForFunction(()=>!document.querySelector(".phone-full")?.getAnimations().length);
      assert(await full.evaluate(el=>[".phone-jacket",".phone-actions",".phone-disc"].every(selector=>{
        const r = el.querySelector(selector).getBoundingClientRect();
        return r.width>0 && r.left>=0 && r.right<=innerWidth && r.top>=32 && r.bottom<=innerHeight-24;
      })), "Player within viewport at "+width+"px");
      await back();
      await full.waitFor({state:"hidden"});
    }
    await page.setViewportSize({width:390,height:815});
    await button("Settings").tap();
    const dialog = page.locator("dialog[open]:not(.app-dialog)");
    const option = (name) => dialog.getByRole("button",{name,exact:true});
    const shuffle = dialog.getByRole("group",{name:"Shuffle style"});
    assert(await shuffle.getByRole("radio",{name:"Fewer repeats"}).isChecked());
    await shot("shuffle");
    await shuffle.getByRole("radio",{name:"Standard"}).tap();
    assert.equal(await page.evaluate(()=>localStorage.getItem("avren-shuffle")),"standard");
    await dialog.locator(".customize-link").tap();
    await shot("appearance");
    assert(await dialog.locator(".designer>header").evaluate(el=>el.getBoundingClientRect().top>=32));
    await option("Iris").tap();
    await option("Player").tap();
    await option("Floating").tap();
    await option("Sleeve").tap();
    await option("Wave").tap();
    await shot("customize");
    await option("Library").tap();
    await option("Roomy").tap();
    await option("Layout").tap();
    await option("Icons").tap();
    await option("Color").tap();
    await option("Mint").tap();
    await shot("color");
    await option("Save look").tap();
    await page.locator(".app-dialog input").fill("My layout");
    await page.locator(".app-dialog-ok").tap();
    await option("Night drive").tap();
    await option("Undo change").tap();
    await option("My layout").tap();
    await dialog.getByLabel("Find a setting").fill("track change");
    await option("Flip").tap();
    await option("Clear").tap();
    assert(await dialog.evaluate(el=>el.scrollWidth===el.clientWidth));
    await option("Done").tap();
    await page.reload();
    await page.locator(".android.Iris.player-floating.artwork-sleeve.density-roomy.navigation-icons.accent-mint.change-flip").waitFor();
    assert.equal(await mini.evaluate(el=>getComputedStyle(el).borderRadius),"30px");
    assert.equal(await mini.evaluate(el=>getComputedStyle(el).getPropertyValue("--accent").trim()),"#4be3ba");
    assert.equal(await page.locator(".phone-tabs button").first().evaluate(el=>getComputedStyle(el).fontSize),"0px");
    await shot("wave-mini");
    // Tap the settled midpoint, after the arrival animation has finished scaling.
    await mini.getByRole("slider",{name:"Mini player seek"}).tap();
    await page.waitForFunction(()=>document.querySelector(".mini-progress").getAttribute("aria-valuenow")==="90");
    await button("Now playing").tap();
    await full.locator(".phone-wave").waitFor();
    await shot("custom-player");
    await back();
    await full.waitFor({state:"hidden"});
    await button("Settings").tap();
    assert(await shuffle.getByRole("radio",{name:"Standard"}).isChecked());
    await shuffle.getByRole("radio",{name:"Fewer repeats"}).tap();
    await dialog.locator(".customize-link").tap();
    await option("Reset layout & style").tap();
    await back();
    await dialog.locator(".customize-link").waitFor();
    await back();
    assert(edits.length>=2 && edits[0].listenEdit.entry.at===edits[1].listenEdit.entry.at);
    assert(edits.every(data=>!data.history && !data.listens && !data.playlists));
    const origin = { id:"list-1234567890123", name:"Test shelf", kind:"playlist" };
    library.history=songs.slice(0,2);
    library.playlists=[{...origin,tracks:songs}];
    library.listens=[0,1,0].map((i,n)=>({...songs[i],at:Date.now()-n*120000,seconds:120,origin}));
    await page.evaluate(()=>localStorage.setItem("avren-appearance",JSON.stringify({likeshelf:"Show"})));
    await page.reload();
    await button("Home").tap();
    const recent=page.locator(".home-recent");
    assert.equal(await recent.getByText("Test shelf").count(),1);
    assert.equal(await recent.getByText("Borderline").count(),0);
    const gaps = await page.locator(".phone-home").evaluate(home => {
      const sections = [...home.querySelectorAll(".home-sections > section")];
      return sections.map((section,i)=>section.getBoundingClientRect().top -
        (sections[i-1] || home.querySelector(".phone-quick")).getBoundingClientRect().bottom);
    });
    assert(gaps.length===3 && gaps[0]>=16 && new Set(gaps).size===1, "Even home section gaps: "+gaps);
    await page.locator("main").evaluate(el=>el.scrollTo(0,el.querySelector(".phone-quick").offsetTop));
    await shot("shelves");
    await button("History").tap();
    const group=page.locator(".history-toggle");
    await group.getByText("2 songs · 3 plays").waitFor();
    await shot("history");
    assert.deepEqual(await page.locator(".play-history .song-hit").allTextContents(),
      ["Borderline","Espresso","Borderline"]);
    assert.equal(await page.locator(".played-at").count(),3);
    await group.tap();
    assert.equal(await page.locator(".play-history .played-at").count(),0);
    await button("Timeline").tap();
    assert.equal(await page.locator(".play-history .played-at").count(),3);
    await page.locator(".phone-tabs").getByRole("button",{name:"Stats"}).tap();
    await button("Listening recap").tap();
    await recap.getByText("6m 0s").waitFor();
    await page.waitForFunction(()=>!document.querySelector("dialog.listening-recap")?.getAnimations().length);
    await shot("recap");
    assert(await recap.evaluate(el => el.querySelector("header").getBoundingClientRect().top >= 32 &&
      el.querySelector("footer").getBoundingClientRect().bottom <= innerHeight - 24));
    await swipe(280,350,-170,0);
    await recap.getByRole("heading",{name:"Borderline"}).waitFor();
    await shot("recap-song");
    const advance=recap.getByRole("button",{name:"Next",exact:true});
    await advance.tap();
    await recap.getByRole("heading",{name:"Tame Impala"}).waitFor();
    await shot("recap-artist");
    await advance.tap();
    await recap.getByText("Your busiest hour").waitFor();
    assert.equal(await recap.locator(".recap-hours i").count(),24);
    await shot("recap-hour");
    await advance.tap();
    assert.deepEqual(await recap.locator("li b").allTextContents(),["Borderline","Espresso"]);
    await shot("recap-list");
    await page.setViewportSize({width:320,height:601});
    assert(await recap.evaluate(el=> el.scrollWidth===el.clientWidth &&
      el.querySelector("footer").getBoundingClientRect().bottom <= innerHeight-24 &&
      el.querySelector(".recap-next").getBoundingClientRect().right <= innerWidth));
    await button("Play top songs").tap();
    await recap.waitFor({state:"hidden"});
    await page.setViewportSize({width:390,height:815});
    await visible("Borderline");
    await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime > 0.1));
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.reload();
    await page.locator(".android.still .phone-tabs").waitFor();
    await button("Library").tap();
    await page.getByRole("heading",{name:"Your library"}).waitFor();
    assert.equal(await page.evaluate(()=>document.getAnimations().length),0);
    // Verify swiping the floating mini-player left dismisses/stops music.
    const miniEnd = await mini.boundingBox();
    await swipe(195, miniEnd.y + 25, -136, 0);
    await mini.waitFor({state:"hidden"});
    const cold = { ...songs[0], id: "uncached001", title: "Test Track", artist: "Fixture", source: "youtube" };
    library.history = [cold];
    library.listens = [];
    await page.evaluate(owner => {
      localStorage.setItem("avren-sound", JSON.stringify({cache:false, preload:false}));
      localStorage.setItem("avren-canon-v4-" + owner, JSON.stringify({
        "test track|fixture":{encUrl:"outdatedmetadata0000", updatedAt:Date.now()},
      }));
    }, owner);
    const attempts = [];
    let phase = "fallback";
    await page.route("**/__avren/audio/"+cold.id+"**", r => {
      const url = new URL(r.request().url());
      const params = url.searchParams;
      const media = r.request().resourceType() === "media";
      attempts.push({phase, params, media});
      if ((phase === "fallback" && !params.get("skipSource")?.includes("piped")) ||
          (phase === "restore" && (media || params.has("enc"))))
        return r.fulfill({status:502,json:{error:"Stale stream"}});
      return r.fallback();
    });
    await page.reload();
    await button("Home").tap();
    await button("Play Test Track").first().tap();
    await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime>.1));
    assert(attempts[0].params.has("enc"), "Preserve the normal lookup first");
    const exact = attempts.at(-1).params;
    assert.equal(exact.get("skipSource"),"saavn,audius,archive,piped");
    assert(!exact.has("enc"));
    await transport("seek",42);
    await page.waitForFunction(()=>window.decks.some(a=>!a.seeking && a.currentTime>42));
    phase = "resume";
    await resumeAfterIdle();
    assert(attempts.some(a=>a.phase==="resume" && a.params.has("refresh")));
    // Close while still playing, without pausing to force a save first.
    phase = "restore";
    await page.reload();
    await visible(cold.title);
    assert(!attempts.some(a=>a.phase==="restore"),"No network playback before Play");
    await mini.getByRole("button",{name:"Play",exact:true}).tap();
    await page.waitForFunction(()=>window.decks.some(a=>a.src.startsWith("blob:") &&
      !a.paused && !a.seeking && a.currentTime>42.5));
    const restored = attempts.filter(a=>a.phase==="restore");
    assert(restored.some(a=>a.media) && restored.some(a=>!a.media));
    assert(restored.every(({params})=>params.get("title")===cold.title &&
      params.get("artist")===cold.artist && params.has("refresh") && !params.has("enc")));
    assert.equal(await page.locator(".recovery").count(),0);
    assert(!log.some(path=>path.startsWith("audio/")), "Playback stays on the device");
    await transport("pause");
    await earlyNext();
    await artistScreens();
    assert.deepEqual(problems,[]);
    console.log("Android navigation, cache, lyrics, sync, on-device fallback, idle resume and uncached restore passed.");
  } catch(e) {
    console.error(problems,log,await page.evaluate(()=>window.decks?.map(a=>[a.src,a.paused,a.currentTime,a.error?.message])));
    await shot("failed");
    throw e;
  } finally {
    await browser.close(); server.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
