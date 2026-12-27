// Use the exported client, its bundled YouTube parser and a generated test
// tone. Intercept every request, including the desktop loopback bridge.
const assert = require("node:assert/strict");
const { web, bridge } = require("../apps/web/lib/origins.json");
const owner = "r".repeat(43);
const song = {
  id: "Ju2aegWdP2Q", title: "Rook, Vol. 1 (feat. Raftaar)", artist: "Samay Raina",
  duration: 153, coverUrl: "/art/records.jpg",
};
const replacement = "CMElEq3Rb1A";
function video(id, title, artist = song.artist, duration = "2:36") {
  const column = (...runs) => ({musicResponsiveListItemFlexColumnRenderer:{text:{runs}}});
  const watchEndpoint = {videoId:id, watchEndpointMusicSupportedConfigs:{
    watchEndpointMusicConfig:{musicVideoType:"MUSIC_VIDEO_TYPE_OMV"},
  }};
  return {musicResponsiveListItemRenderer:{
    playlistItemData:{videoId:id},
    flexColumns:[
      column({text:title, navigationEndpoint:{watchEndpoint}}),
      column({text:artist, navigationEndpoint:{browseEndpoint:{browseId:"UC"+"x".repeat(22)}}},
        {text:" • "}, {text:duration}),
    ],
  }};
}
const videos = {musicShelfRenderer:{title:{runs:[{text:"Videos"}]},contents:[
  video(song.id, song.title),
  video("wrongartist", song.title, "Other channel"),
  video("wronglength", song.title, song.artist, "4:10"),
  video("wrongmix001", "Rook Volume 1 | Remix"),
  video("wrongtitle1", "Rook Volume 2"),
  video(replacement, "ROOK VOLUME 1 | SAMAY RAINA x RAFTAAR x DEEP KALSI"),
]}};
const results = {contents:{tabbedSearchResultsRenderer:{tabs:[
  {tabRenderer:{selected:true,content:{sectionListRenderer:{contents:[videos]}}}},
]}}};

module.exports = async function checkYoutube(browser, local, tone) {
  for (const platform of ["android", "desktop", "web"]) {
    const android = platform === "android";
    const origin = platform === "web" ? web : "https://player.avren.invalid";
    const device = platform === "web" ? bridge : origin;
    const page = await browser.newPage({
      userAgent: "Mozilla/5.0 Chrome/135.0" + (android ? " Android 15 AvrenLocal/2 AvrenPlayback/1" :
        platform === "desktop" ? " AvrenLocal/2" : ""),
      viewport: {width:android ? 390 : 1280, height:815}, serviceWorkers:"block",
    });
    const attempts = [], queries = [], errors = [];
    page.setDefaultTimeout(9000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      window.decks = [];
      window.Audio = class extends Audio { constructor(){ super(); window.decks.push(this); } };
    });
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const headers = {"Access-Control-Allow-Origin":origin};
      if (path === "/api/me") return route.fulfill({json:{
        user:{id:owner,name:"Avery",admin:false}, expires:Date.now()+86400000,
        library:{history:[song],likes:[],playlists:[]}, registration:true, notice:"",
      }});
      if (path.startsWith("/__avren/audio/") || path.startsWith("/api/audio/")) {
        attempts.push(url);
        if (path !== "/__avren/audio/"+replacement)
          return route.fulfill({status:502,headers,json:{error:"Unavailable"}});
        const start = Number(req.headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
        return route.fulfill({status:206, contentType:"audio/wav", body:tone.subarray(start),
          headers:{...headers,"Accept-Ranges":"bytes","Content-Range":"bytes "+start+"-"+(tone.length-1)+"/"+tone.length}});
      }
      if (path === "/__avren/meta/youtube/search") {
        queries.push([url.origin, JSON.parse(url.searchParams.get("body")).query]);
        if (android && queries.length === 1) return route.fulfill({status:502,headers,json:{}});
        return route.fulfill({json:results,headers});
      }
      if (path.startsWith("/api/") || path.startsWith("/__avren/"))
        return route.fulfill({json:{},headers});
      if (url.origin !== origin) return route.abort();
      return route.fulfill({response:await page.request.get(local+path)});
    });
    try {
      await page.goto(origin);
      await page.getByRole("button",{name:android ? "Play "+song.title : "Play again",exact:true}).first().click();
      await page.waitForFunction(id=>window.decks.some(a=>a.src.includes(id) && !a.paused && a.currentTime>.8),replacement);
      assert.deepEqual(queries, Array(android ? 2 : 1).fill([device,song.title+" "+song.artist]));
      assert(attempts[0].pathname.endsWith(song.id));
      assert(attempts.every(url=>url.origin===device && [song.id,replacement].includes(url.pathname.split("/").pop())));
      assert.equal(attempts.at(-1).searchParams.get("skipSource"),"saavn,audius,archive,piped");
      assert.equal(await page.evaluate(owner=>JSON.parse(localStorage.getItem("avren-player-"+owner+"-progress")).track,owner),song.id);
      await page.waitForFunction(({owner,id}) => new Promise(resolve => {
        const open = indexedDB.open("avren-copies-"+owner);
        open.onsuccess = () => {
          const db = open.result;
          const request = db.transaction("audio").objectStore("audio").getAllKeys();
          request.onsuccess = () => { db.close(); resolve(request.result.length === 1 && request.result[0] === id); };
        };
      }),{owner,id:song.id});
      assert.equal(await page.locator(".recovery").count(),0);
      assert.deepEqual(errors,[]);
    } finally { await page.close(); }
  }
  console.log("Unavailable YouTube Music ID recovered on Android, desktop and browser with original queue identity.");
};
