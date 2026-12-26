// Exercise the Android-only shell against the exported bundle using real
// Chromium touch events, a controlled account, and local test streams.
const assert = require("node:assert/strict");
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
  const page = await browser.newPage({
    viewport:{width:390,height:815},isMobile:true,hasTouch:true,
    userAgent:"Mozilla/5.0 (Linux; Android 15; wv) AppleWebKit/537.36 Chrome/135.0.0.0 Mobile AvrenLocal/2 AvrenPlayback/1",
  });
  const log = [], problems = [];
  const button = (name) => page.getByRole("button",{name,exact:true});
  const mini = page.locator(".phone-mini");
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
    if (path==="library") return r.fulfill({json:Object.assign(library,data)});
    if (path==="lyrics") return r.fulfill({json:[{trackName:data.title,artistName:data.artist,duration:180,
      text:"[00:00.00] First line\n[00:06.00] Second line",synced:true}]});
    if (path==="views/"+songs[0].id) return r.fulfill({json:{views:23455678}});
    if (path==="search/all") return r.fulfill({json:{
      query:data.query, songs, topResult:songs[0], albums:[], eps:[], artists:[],
      playlists:[], podcasts:[], sources:[], suggestions:[], degraded:false,
    }});
    if (path==="search/suggest") return r.fulfill({json:{suggestions:[]}});
    if (path==="related" || path==="search") return r.fulfill({json:songs});
    return r.fulfill({json:{}});
  });
  await page.route("**/__avren/**", r => {
    const url = new URL(r.request().url());
    log.push(url.pathname);
    if (url.pathname==="/__avren/session") return r.fulfill({body:""});
    if (url.pathname.includes("/quality/")) return r.fulfill({json:{rates:{},flac:false}});
    const start = Number(r.request().headers().range?.match(/bytes=(\d+)/)?.[1]||0);
    return r.fulfill({status:206,contentType:"audio/wav",
      headers:{"Accept-Ranges":"bytes","Content-Range":"bytes "+start+"-"+(tone.length-1)+"/"+tone.length},
      body:tone.subarray(start)});
  });
  try {
    await page.goto("http://127.0.0.1:"+server.address().port);
    await button("Play Borderline").first().waitFor();
    assert.equal(await page.locator(".back-forward,.side,.tabs,.phone-mini").count(),0);
    await shot("home");
    // Cross the snap midpoint even when the host delivers a slow swipe.
    await swipe(292,155,-225,3);
    assert(await page.locator(".phone-highlights").evaluate(e=>e.scrollLeft>200));
    assert.equal(await page.locator(".phone-tabs [aria-current]").innerText(),"Home");
    await button("Play Borderline").first().tap();
    await visible("Borderline");
    await page.waitForFunction(()=>localStorage.getItem("avren-lyric-cache-"+localStorage.getItem("avren-local-owner")));
    // The current song and three upcoming songs are saved asynchronously.
    // Lyrics completing doesn't imply that the last IndexedDB write has landed.
    const cached = await page.waitForFunction(async owner => {
      const db = await new Promise(resolve => {
        const req=indexedDB.open("avren-copies-"+owner);
        req.onsuccess=()=>resolve(req.result);
      });
      const keys = await new Promise(resolve => {
        const req=db.transaction("audio").objectStore("audio").getAllKeys();
        req.onsuccess=()=>resolve(req.result);
      });
      db.close();
      return keys.length >= 4 && keys;
    },owner,{polling:100});
    assert.deepEqual(await cached.jsonValue(),songs.slice(0,4).map(t=>t.id));
    assert(log.includes("/__avren/session"));
    const loaded = log.filter(s=>s.includes("/audio/")).length;
    assert(log.includes("/__avren/audio/"+songs[1].id) && log.includes("/__avren/audio/"+songs[2].id));
    await shot("mini");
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
    for (const action of ["pause","play"]) {
      await page.evaluate(action=>window.dispatchEvent(new CustomEvent("avren-transport",{detail:{action}})), action);
      await button(action==="pause"?"Play":"Pause").waitFor();
    }
    for (const expected of ["Play","Pause","Play","Pause"]) {
      await page.evaluate(()=>window.dispatchEvent(new CustomEvent("avren-transport",{detail:{action:"toggle"}})));
      await button(expected).waitFor();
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
    await page.getByText("First line").waitFor();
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
      await shot("home"+width);
      assert(await page.locator("main").evaluate(e=>e.scrollWidth===e.clientWidth));
      await button("Now playing").tap();
      await shot("full"+width);
      await full.waitFor();
      await page.waitForFunction(()=>!document.querySelector(".phone-full")?.getAnimations().length);
      assert(await full.evaluate(el=>[".phone-jacket",".phone-actions",".phone-disc"].every(selector=>{
        const r = el.querySelector(selector).getBoundingClientRect();
        return r.width>0 && r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight;
      })), "Player within viewport at "+width+"px");
      await back();
      await full.waitFor({state:"hidden"});
    }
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
    assert.deepEqual(problems,[]);
    console.log("APK touch navigation, four-song cache, early skips, lyrics, sync, sheets and Android Back passed.");
  } catch(e) {
    console.error(problems,log);
    await shot("failed");
    throw e;
  } finally {
    await browser.close(); server.close();
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
