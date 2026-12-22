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
  const credits: { title: string; artist: string; duration: number }[] = [];
  const missing: string[] = [];
  let count = 0;
  let lastAdvance = Date.now();
  while (count < total) {
    signal.throwIfAborted();
    const batch = await grid.evaluate((el, start) => {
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
      // Move by rendered rows, not a fixed pixel distance. Wait at gaps while
      // Spotify loads the next section rather than skipping to a later song.
      let next = start + 1;
      let last = -1;
      rows.forEach((row, i) => {
        if (row.index === next) {
          last = i;
          next++;
        }
      });
      if (last >= 0)
        rendered[last].scrollIntoView({ block: "center", behavior: "instant" });
      return { rows, total: Number(el.getAttribute("aria-rowcount")) - 1 };
    }, count);
    if (batch.total !== total) throw incomplete();
    const previous = count;
    for (const { index, title, artist, time } of batch.rows) {
      if (index !== count + 1 || index > total) continue;
      count++;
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
    if (count > previous) lastAdvance = Date.now();
    if (Date.now() - lastAdvance > 12000) throw incomplete();
    if (count < total) await delay(120, undefined, { signal });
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
  if (active >= 2)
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
    browser = await chromium.launch({
      executablePath: process.env.CHROME_BIN || undefined,
      chromiumSandbox: true,
      timeout: 10000,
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
        (!request.isNavigationRequest() || target.href === url);
      return allowed ? route.continue() : route.abort();
    });
    const response = await page.goto(url, {
      waitUntil: "domcontentloaded",
      timeout: 18000,
    });
    if (!response?.ok() || page.url() !== url) throw incomplete();
    return await readPlaylistGrid(page, minimum, stop);
  } finally {
    stop.removeEventListener("abort", cancel);
    await browser?.close().catch(() => {});
    active--;
  }
}
