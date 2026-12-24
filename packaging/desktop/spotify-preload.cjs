// Run before the public player starts in both Electron and Android. Only
// normalized credits leave the page, never session data or media URLs.
function installSpotifyReader() {
  const match = location.pathname.match(/^\/(?:intl-[\w-]+\/)?(playlist|album)\/([a-zA-Z0-9]{22})\/?$/);
  if (location.origin !== "https://open.spotify.com" || !match || window.__avrenReader) return;
  window.__avrenReader = true;
  const [, kind, id] = match;
  const source = "spotify:" + kind + ":" + id;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const deadline = Date.now() + 105000;
  let name = "", cover = "", total = 0, paging = false;
  const slots = new Map();
  function validCover(url) {
    if (typeof url !== "string") return "";
    const trimmed = url.trim();
    // Skip Spotify's auto-generated 4-song mosaic collage; keep only real custom/album covers.
    if (/^https:\/\/(?:i\.scdn\.co|image-cdn-(?:ak|fa)\.spotifycdn\.com)\/[\w.~%=&?+/-]+$/.test(trimmed))
      return trimmed.slice(0, 512);
    return "";
  }
  const finish = truncated => {
    const credits = [], missing = [];
    for (const [index, credit] of [...slots].sort(([a], [b]) => a - b)) {
      if (credit) credits.push(credit);
      else missing.push("Unavailable or non-music entry at position " + (index + 1));
    }
    const title = name || document.querySelector("h1")?.textContent || document.title.replace(/\s*[|-]\s*Spotify.*$/i, "");
    const resolvedCover = cover || validCover(document.querySelector('meta[property="og:image"]')?.getAttribute("content"));
    window.__avrenResult = credits.length
      ? {
          source,
          name: (title || "Spotify playlist").trim().slice(0, 50),
          ...(resolvedCover ? { cover: resolvedCover } : {}),
          credits,
          missing,
          truncated,
        }
      : { error: "No public songs found. Check the Spotify link and playlist visibility." };
  };
  function credit(title, artist, duration, uri) {
    if (!title?.trim() || !artist?.trim()) return;
    return {
      title: title.trim().slice(0, 150), artist: artist.trim().slice(0, 100),
      duration: Math.max(0, Math.round(Number(duration) || 0)),
      spotifyTrack: uri?.match(/(?:track:|\/track\/)([a-zA-Z0-9]{22})/)?.[1],
    };
  }

  // Keep the public player's actual operation, endpoint, method and variables.
  // Advance by returned positions (including unavailable tracks), not the limit.
  const send = window.fetch.bind(window);
  async function observe(request, response) {
    const url = new URL(request.url);
    const post = request.method === "POST";
    const operation = post ? await request.json() : Object.fromEntries(url.searchParams);
    const vars = post ? operation.variables : JSON.parse(operation.variables || "{}");
    if (vars?.uri !== source || !/^(fetchPlaylist(Contents)?|getAlbum|queryAlbumTracks)$/.test(operation.operationName)) return;
    const first = await response.json();
    const contentOf = data => kind === "album" ? data?.albumUnion?.tracks : data?.playlistV2?.content;
    const initial = contentOf(first.data);
    if (!Array.isArray(initial?.items) || !Number.isSafeInteger(initial.totalCount) || !initial.totalCount) return;
    name ||= first.data.playlistV2?.name || first.data.albumUnion?.name || "";
    if (!cover) {
      const imgs = kind === "album"
        ? first.data.albumUnion?.coverArt?.sources
        : first.data.playlistV2?.images?.items?.[0]?.sources;
      const best = Array.isArray(imgs)
        ? [...imgs].sort((a, b) => (b?.width || 0) - (a?.width || 0)).map(s => validCover(s?.url)).find(Boolean)
        : "";
      if (best) cover = best;
    }
    total = initial.totalCount;
    if (paging || window.__avrenResult) return;
    paging = true;
    try {
      let offset = Number(vars.offset) || 0;
      let page = initial;
      const seen = new Set();
      while (Date.now() < deadline && !window.__avrenResult) {
        if (page?.totalCount !== total || !page.items?.length ||
            (page.pagingInfo?.offset != null && page.pagingInfo.offset !== offset)) return;
        const signature = page.items.map(row => row?.uid || row?.itemV2?.data?.uri || row?.track?.uri).join(",");
        if (signature.replaceAll(",", "") && seen.has(signature)) return;
        seen.add(signature);
        for (const [i, row] of page.items.entries()) {
          const t = row?.itemV2?.data || row?.itemV3?.data || row?.track;
          const artist = t?.artists?.items?.map(a => a?.profile?.name).filter(Boolean).join(", ");
          const track = t && (!t.__typename || t.__typename === "Track")
            ? credit(t.name, artist, (t.trackDuration || t.duration)?.totalMilliseconds / 1000, t.uri)
            : undefined;
          slots.set(offset + i, track);
        }
        if (slots.size === total) return finish(false);
        offset += page.items.length;
        if (offset >= total) offset = 0;
        const variables = { ...vars, offset, limit: Math.min(100, total - offset) };
        if (!post) url.searchParams.set("variables", JSON.stringify(variables));
        let result;
        for (let retry = 0; retry < 3; retry++) {
          result = await send(url, {
            method: request.method, headers: request.headers, credentials: request.credentials,
            body: post ? JSON.stringify({ ...operation, variables }) : undefined,
            signal: AbortSignal.timeout(10000), redirect: "error",
          }).catch(() => null);
          if (result?.ok) break;
          if (result && result.status < 500 && result.status !== 429) return;
          await sleep(Math.max(500 * (retry + 1), (Number(result?.headers.get("retry-after")) || 0) * 1000));
        }
        if (!result?.ok) return;
        page = contentOf((await result.json()).data);
      }
    } finally {
      paging = false;
    }
  }
  window.fetch = function(input, init) {
    const href = input?.url || String(input);
    if (window.__avrenResult || !/^https:\/\/api-partner\.spotify\.com\/pathfinder\/v\d+\/query(?:\?|$)/.test(href))
      return send(input, init);
    let request;
    try { request = new Request(input instanceof Request ? input.clone() : input, init); }
    catch { return send(input, init); }
    return send(input, init).then(response => {
      if (response.ok) void observe(request, response.clone()).catch(() => {});
      return response;
    });
  };

  // If a response is missing, fill gaps from numbered rows. Stalled grids
  // and unverified page boundaries are previews, never successful imports.
  async function readGrid() {
    await sleep(3500);
    let last = 0, advanced = Date.now(), stable = 0;
    while (Date.now() < deadline && !window.__avrenResult) {
      if (paging) { advanced = Date.now(); await sleep(250); continue; }
      const grid = document.querySelector('[data-testid="' + kind + '-tracklist"]') || document.querySelector('[role="grid"][aria-rowcount]');
      const rows = grid?.querySelectorAll('[data-testid="tracklist-row"]');
      if (!rows?.length) { await sleep(300); continue; }
      const expected = Math.max(total, Number(grid.getAttribute("aria-rowcount")) - 1);
      for (const row of rows) {
        const pos = Number(row.closest("[aria-rowindex]")?.getAttribute("aria-rowindex")) - 2;
        if (!Number.isInteger(pos) || pos < 0 || slots.get(pos)) continue;
        const link = row.querySelector('a[href*="/track/"]');
        const artists = Array.from(row.querySelectorAll('a[href*="/artist/"]'), a => a.textContent.trim()).join(", ");
        const clock = row.querySelector('[role="gridcell"]:last-child')?.textContent?.trim() || "";
        const track = credit(link?.textContent, artists, clock.split(":").reduce((s, n) => s*60+Number(n), 0), link?.href);
        if (track) slots.set(pos, track);
      }
      if (slots.size > last) { last = slots.size; advanced = Date.now(); stable = 0; }
      let gap = 0;
      while (slots.has(gap)) gap++;
      if (expected && gap === expected && slots.size === expected) {
        if (++stable >= 6) return finish(!total && expected % 50 === 0);
      } else stable = 0;
      if (Date.now() - advanced > 12000) break;
      const first = Number(rows[0].closest("[aria-rowindex]")?.getAttribute("aria-rowindex")) - 2;
      let scroller = grid.parentElement;
      while (scroller && scroller.scrollHeight <= scroller.clientHeight + 10) scroller = scroller.parentElement;
      if (scroller && first > gap) scroller.scrollTop = Math.max(0, scroller.scrollTop - (first - gap + 2)*rows[0].getBoundingClientRect().height);
      else rows[rows.length - 1].scrollIntoView({ block: "center", behavior: "instant" });
      await sleep(190);
    }
    if (!window.__avrenResult) finish(true);
  }
  void readGrid().catch(() => finish(true));
}
if (typeof require === "function" && typeof process !== "undefined" && process.type === "renderer") {
  require("electron").contextBridge.executeInMainWorld({ func: installSpotifyReader });
} else {
  installSpotifyReader();
}
