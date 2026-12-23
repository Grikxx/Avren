import { setTimeout as delay } from "node:timers/promises";
import type { Browser, Page } from "playwright-core";
import { HttpError } from "./db";

const incomplete = () =>
  new HttpError(
    502,
    "Spotify didn't show the whole playlist. Try again shortly.",
  );

// Spotify virtualizes the public track list. Keep only rows in the playlist
// grid, in its numbered order. The header occupies the first ARIA row.
export async function readPlaylistGrid(
  page: Page,
  minimum: number,
  signal: AbortSignal,
) {
  const grid = page.locator(
    '[data-testid="playlist-tracklist"][aria-rowcount]',
  );
  await grid
    .locator('[data-testid="tracklist-row"]')
    .first()
    .waitFor({ timeout: 20000 });
  const total = Number(await grid.getAttribute("aria-rowcount")) - 1;
  if (!Number.isSafeInteger(total) || total < minimum) throw incomplete();
  const collected = new Map<number, { title?: string; artist?: string; time?: string }>();
  let lastSize = 0;
  let lastAdvance = Date.now();
  let stallScrolls = 0;
  while (collected.size < total) {
    signal.throwIfAborted();
    const batch = await grid.evaluate((el, needScroll) => {
      const rendered = Array.from(
        el.querySelectorAll('[data-testid="tracklist-row"]'),
      );
      const rows = rendered.map((row) => {
        const index =
          Number(
            row.closest("[aria-rowindex]")?.getAttribute("aria-rowindex"),
          ) - 1;
        const title = row
          .querySelector('a[href^="/track/"]')
          ?.textContent?.trim();
        const artist = Array.from(row.querySelectorAll('a[href^="/artist/"]'))
          .map((a) => a.textContent?.trim())
          .filter(Boolean)
          .join(", ");
        const time = row
          .querySelector('[role="gridcell"]:last-child')
          ?.textContent?.trim();
        return { index, title, artist, time };
      });
      if (rendered.length) {
        rendered[rendered.length - 1]!.scrollIntoView({
          block: "center",
          behavior: "instant",
        });
      }
      if (needScroll) {
        // Fallback: explicitly nudge every scrollable ancestor when virtual
        // row scrolling stalls around track 100+.
        let node: HTMLElement | null = el as HTMLElement;
        while (node) {
          if (node.scrollHeight > node.clientHeight + 20) {
            node.scrollTop += Math.max(400, node.clientHeight * 0.85);
          }
          node = node.parentElement;
        }
        window.scrollBy(0, 800);
      }
      return { rows, total: Number(el.getAttribute("aria-rowcount")) - 1 };
    }, stallScrolls > 0);
    if (batch.total !== total) throw incomplete();
    for (const row of batch.rows) {
      if (row.index >= 1 && row.index <= total && !collected.has(row.index)) {
        collected.set(row.index, {
          title: row.title,
          artist: row.artist,
          time: row.time,
        });
      }
    }
    if (collected.size > lastSize) {
      lastSize = collected.size;
      lastAdvance = Date.now();
      stallScrolls = 0;
    } else {
      stallScrolls++;
    }
    if (Date.now() - lastAdvance > 18000) break;
    if (collected.size < total) await delay(stallScrolls > 2 ? 320 : 140, undefined, { signal });
  }
  const credits: { title: string; artist: string; duration: number }[] = [];
  const missing: string[] = [];
  const ordered = [...collected.entries()].sort((a, b) => a[0] - b[0]);
  if (ordered.length < minimum) throw incomplete();
  for (const [index, { title, artist, time }] of ordered) {
    if (!title || !artist) {
      missing.push("Unavailable or non-music entry at position " + index);
      continue;
    }
    const duration =
      time && /^\d+(:[0-5]\d){1,2}$/.test(time)
        ? time.split(":").reduce((seconds, n) => seconds * 60 + Number(n), 0)
        : 0;
    credits.push({
      title: title.slice(0, 150),
      artist: artist.slice(0, 100),
      duration,
    });
  }
  if (!credits.length) throw incomplete();
  return { credits, missing };
}

let active = 0;

// Only the canonical public page in a fresh, unsigned browser. Never accept a
// navigation URL from the caller or reuse a listener's browser profile.
export async function publicPlaylist(
  id: string,
  minimum: number,
  signal: AbortSignal,
) {
  if (!/^[a-zA-Z0-9]{22}$/.test(id)) throw incomplete();
  const maxActive = process.env.RENDER ? 1 : 2;
  if (active >= maxActive)
    throw new HttpError(
      503,
      "Playlist imports are busy. Try again in a moment.",
    );
  active++;
  const stop = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
  let browser: Browser | undefined;
  const cancel = () => {
    void browser?.close().catch(() => {});
  };
  stop.addEventListener("abort", cancel, { once: true });
  try {
    stop.throwIfAborted();
    const { chromium } = await import("playwright-core");
    const container = !!process.env.RENDER;
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN || undefined,
      chromiumSandbox: !container,
      args: container ? ["--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--no-zygote"] : [],
      timeout: 15000,
    });
    stop.throwIfAborted();
    const page = await browser.newPage({
      viewport: { width: 1360, height: 1800 },
      locale: "en-US",
      serviceWorkers: "block",
    });
    const url = "https://open.spotify.com/playlist/" + id;
    await page.route("**/*", (route) => {
      const request = route.request();
      const target = new URL(request.url());
      const allowed =
        target.protocol === "https:" &&
        !target.port &&
        /(^|\.)(spotify\.com|spotifycdn\.com|scdn\.co)$/.test(
          target.hostname,
        ) &&
        !["image", "media", "font"].includes(request.resourceType()) &&
        (!request.isNavigationRequest() || target.pathname.replace(/\/+$/, "") === "/playlist/" + id);
      return allowed ? route.continue() : route.abort();
    });
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 22000,
    });
    const finalPath = new URL(page.url()).pathname.replace(/\/+$/, "");
    if (!response?.ok() || finalPath !== "/playlist/" + id) throw incomplete();
    return await readPlaylistGrid(page, minimum, stop);
  } finally {
    stop.removeEventListener("abort", cancel);
    await browser?.close().catch(() => {});
    active--;
  }
}
