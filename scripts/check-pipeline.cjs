// Load the exact production export in each shell. All network responses are
// fixtures, including the companion on 127.0.0.1. No real media is fetched.
const assert = require("node:assert/strict");
const { web, bridge } = require("../apps/web/lib/origins.json");
const { musicEndpoint } = require("../apps/api/dist/music-routes.js");

module.exports = async function checkPipeline(browser, local, tone) {
  for (const platform of ["desktop","web","android"]) {
    const android = platform === "android";
    const origin = platform === "web" ? web : "https://player.avren.invalid";
    const device = platform === "web" ? bridge : origin;
    const page = await browser.newPage({
      userAgent: "Mozilla/5.0 Chrome/135.0" + (android ? " Android 15 AvrenLocal/2 AvrenPlayback/1" :
        platform === "desktop" ? " AvrenLocal/2" : ""),
      viewport: {width: android ? 320 : 1280, height: android ? 680 : 815}, serviceWorkers:"block",
    });
    const owner = "p".repeat(43);
    const library = {history:[],likes:[],playlists:[]};
    let releaseSad;
    const delayed = new Promise(resolve => { releaseSad = resolve; });
    const calls = [], errors = [], requests = [];
    const moods = ["Gym","Morning","Afternoon","Night","Happy","Sad","Calm","Romantic"];
    const button = name => page.getByRole("button",{name,exact:true}).first();
    const video = "ToneVideo01";
    page.setDefaultTimeout(7000);
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => {
      window.decks = [];
      window.Audio = class extends Audio { constructor(){super(); window.decks.push(this);} };
      window.searchReplies = 0;
      window.Worker = class extends Worker {
        constructor(url,options) {
          super(url,options);
          if (options?.name === "avren-library")
            this.addEventListener("message",()=>window.searchReplies++);
        }
      };
    });
    await page.route("**/*", async route => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      const headers = {"Access-Control-Allow-Origin":origin};
      if (path.startsWith("/api/") && musicEndpoint.test(path.slice(5))) errors.push(req.url());
      if (path === "/api/me") return route.fulfill({json:{
        user:{id:owner,name:"Avery",admin:false}, expires:Date.now()+86400000,
        library, registration:true, notice:"",
      }});
      if (path.startsWith("/api/")) return route.fulfill({json:{}});
      if (path.startsWith("/__avren/")) {
        if (url.origin !== device) errors.push(url.href);
        requests.push(url);
        if (path === "/__avren/meta/saavn") {
          const params = url.searchParams;
          const q = params.get("q") || "";
          const verb = params.get("__call");
          if (verb === "search.getResults") {
            calls.push(q);
            const mood = moods.find(m => q.includes(m.toLowerCase()));
            if (mood === "Sad") await delayed;
            if (mood) return route.fulfill({headers,json:{results:[
              {id:"test"+mood,title:mood+" fixture",primary_artists:"The Fixtures",duration:180,
                encrypted_media_url:"fixture-metadata-12345678"},
            ]}});
          }
        }
        if (path === "/__avren/meta/youtube/info/"+video)
          return route.fulfill({headers,json:{title:"Pinned fixture",author_name:"The Fixtures"}});
        if (path === "/__avren/audio/"+video) {
          const start = Number(req.headers().range?.match(/bytes=(\d+)/)?.[1] || 0);
          return route.fulfill({status:206,contentType:"audio/wav",body:tone.subarray(start),
            headers:{...headers,"Accept-Ranges":"bytes","Content-Range":"bytes "+start+"-"+(tone.length-1)+"/"+tone.length}});
        }
        if (path.includes("/quality/")) return route.fulfill({headers,json:{rates:{},flac:false}});
        // This deliberately fails every non-mood search and home request.
        return route.fulfill({headers,status:503,json:{error:"Test device provider unavailable."}});
      }
      if (url.origin !== origin) return route.abort();
      const response = await page.request.get(local+path);
      return route.fulfill({response,headers:{...response.headers(),
        "Content-Security-Policy":"worker-src "+origin+"/_next/static/"}});
    });
    try {
      await page.goto(origin);
      await button(android ? "Discover" : "Suggestions").click();
      const rows = page.locator(".discovery .song-list .labels b");
      for (const name of moods) {
        if (name==="Romantic") {
          await button("More moods").click();
          await page.locator(".style-popup:visible").waitFor();
          const picker = page.locator(".style-popup:visible");
          assert.equal(await picker.locator("section button").count(),36);
          assert(await picker.evaluate(el => el.scrollWidth <= el.clientWidth+1));
          if (process.env.AVREN_SCREENSHOTS) await page.waitForTimeout(380);
          if (process.env.AVREN_SCREENSHOTS) await page.screenshot({
            path:require("node:path").join(process.env.AVREN_SCREENSHOTS,"moods-"+platform+".png"),
          });
          await picker.getByRole("button",{name,exact:true}).click();
          assert(await button("More moods").evaluate(el=>el===document.activeElement),
            "Return keyboard focus to the button that opened the mood picker");
        } else await button(name).click();
        await page.getByRole("heading",{name:name+" mix",exact:true}).waitFor();
        if (name==="Sad") {
          // The local list must be usable while the provider is blocked.
          await rows.first().waitFor();
          await button("Home").click();
          await button(android ? "Discover" : "Suggestions").click();
          await page.getByRole("heading",{name:"Sad mix",exact:true}).waitFor();
          releaseSad();
        }
        await page.locator(".discovery .song-list b").filter({hasText:name+" fixture"}).first().waitFor();
        if (name!=="Romantic") assert.equal(await button(name).getAttribute("aria-pressed"),"true");
        if (name==="Happy" && process.env.AVREN_SCREENSHOTS) await page.waitForTimeout(380);
        if (name==="Happy" && process.env.AVREN_SCREENSHOTS) await page.screenshot({
          path:require("node:path").join(process.env.AVREN_SCREENSHOTS,"happy-"+platform+".png"),
        });
        assert(await page.locator(".radio-moods").evaluate(el => el.scrollWidth <= el.clientWidth+1));
      }
      assert.equal(new Set(calls.filter(q=>moods.some(m=>q.includes(m.toLowerCase())))).size,moods.length);
      assert.equal(calls.filter(q=>q.includes("sad")).length,1,"Rejoining pending catalog request");
      await button("Happy").click();
      await page.getByText("Happy fixture",{exact:true}).first().waitFor();
      const before = await rows.allTextContents();
      const count = () => calls.filter(q => q.includes("happy")).length;
      assert.equal(count(),1,"Switching back must reuse the local mix");
      await button("Home").click();
      await button(android ? "Discover" : "Suggestions").click();
      await page.getByRole("heading",{name:"Happy mix",exact:true}).waitFor();
      assert.deepEqual(await rows.allTextContents(),before);
      await page.reload();
      await button(android ? "Discover" : "Suggestions").click();
      await page.getByRole("heading",{name:"Happy mix",exact:true}).waitFor();
      assert.deepEqual(await rows.allTextContents(),before);
      assert.equal(count(),1,"No catalog reload for a restored mood");
      await page.locator(".radio-controls").getByRole("button",{name:"Refresh",exact:true}).click();
      await page.getByText("Happy fixture",{exact:true}).first().waitFor();
      assert.equal(count(),2,"Explicit refresh should fetch exactly once");
      assert(await page.evaluate(()=>window.decks.every(a=>a.paused)));
      assert(!requests.some(url => url.pathname.includes("/audio/")));
      await button("Search").click();
      const input = page.getByLabel("Search music").first();
      await input.fill("unavailable fixture");
      await page.getByText("Test device provider unavailable.", {exact:false}).first().waitFor();
      assert(requests.some(url=>url.pathname.endsWith("/youtube/search")));
      await input.fill("https://youtu.be/"+video);
      await page.locator(".track-row").getByText("Pinned fixture",{exact:true}).first().click();
      await page.waitForFunction(()=>window.decks.some(a=>!a.paused && a.currentTime>.2));
      const audio = requests.filter(url=>url.pathname.includes("/audio/"));
      assert(audio.length && audio.every(url => url.pathname.endsWith(video) &&
        url.searchParams.get("skipSource")==="saavn,audius,archive,piped" && !url.searchParams.has("enc")));
      library.playlists = [{id:"list-1234567890123",name:"Test archive",tracks:Array.from({length:10000},(_,i)=>({
        id:String(i).padStart(11,"0"),title:i===9999?"Chromatic Bay":"Blue Track "+i,
        artist:"Test ensemble",coverUrl:"/art/records.jpg",duration:120,
      }))}];
      await page.goto(origin+"/?library=large");
      await button("Search").or(input).first().waitFor();
      if (!await input.isVisible()) await button("Search").click();
      await input.fill("Blue Track");
      await input.fill("Chromatic Bay");
      const localRows = page.locator(".track-row .labels b");
      await localRows.filter({hasText:"Chromatic Bay"}).first().waitFor();
      assert(await page.evaluate(()=>window.searchReplies>0),"Local worker should supply the results");
      assert.equal(await localRows.filter({hasText:"Blue Track"}).count(),0);
      await input.fill("Test archive");
      await page.locator('.page button.secondary').filter({hasText:"Test archive"}).first().waitFor();
      assert.equal(page.workers().length,1,"Reuse the index across queries");
      assert.deepEqual(errors,[]);
    } catch (error) {
      console.error(platform, errors, calls, await page.locator("body").innerText().then(t=>t.slice(0,850)));
      throw error;
    } finally {
      releaseSad();
      await page.unrouteAll({behavior:"wait"});
      await page.close();
    }
  }
  console.log("Device-only music, stable mood mixes, refresh, provider failure, pinned video and a 10,000-track search worker passed on desktop, hosted web and Android.");
};
