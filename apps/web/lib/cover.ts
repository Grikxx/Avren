import { onCatalogReset } from "./catalog-session";
import { getCanonicalCover, canonicalKey } from "./canonical";

const images = new Map<string, string>();
onCatalogReset(() => images.clear());
const listeners = new Map<string, Set<() => void>>();

export function watchImage(key: string, notify: () => void) {
  if (!key) return () => {};
  const bucket = listeners.get(key) ?? new Set();
  listeners.set(key, bucket);
  bucket.add(notify);
  return () => {
    bucket.delete(notify);
    if (!bucket.size) listeners.delete(key);
  };
}

function priority(url?: string) {
  if (!url || url === "/art/records.jpg") return 0;
  if (url.startsWith("https://is1-ssl.mzstatic.com/")) return 6;
  if (/^https:\/\/c(?:\.sop)?\.saavncdn\.com\//.test(url)) return 5;
  if (url.includes(".dzcdn.net/")) return 4;
  if (url.startsWith("https://i.ytimg.com/")) return 2;
  return url.startsWith("https://") ? 3 : 1;
}

export function bestImage(key: string, fallback: string) {
  const saved = images.get(key);
  return saved && priority(saved) >= priority(fallback) ? saved : fallback;
}

export function offerImage(key: string, url: string) {
  if (!key || !url.startsWith("https://") || priority(images.get(key)) >= priority(url)) return;
  if (images.size >= 1500) images.delete(images.keys().next().value!);
  images.set(key, url);
  listeners.get(key)?.forEach(notify => notify());
}

export function songImageKey(track: { id?: string; title?: string; artist?: string }) {
  if (track.id?.startsWith("file:") || !track.title || !track.artist) return "";
  return "song:" + canonicalKey(track.title, track.artist);
}

// Preserve catalog URLs (including saved libraries and shared queues). Request
// a display-sized derivative only on providers with a known size directive.
export function coverSource(url: string, pixels: 256 | 512 | 1080) {
  if (/^https:\/\/(?:lh3\.googleusercontent\.com|yt3\.googleusercontent\.com|yt3\.ggpht\.com)\//.test(url)) {
    return url.replace(/=(?:w(\d+)-h(\d+)|s(\d+))(?=-|$)/, (match, w, h, side) => {
      if (side) return Number(side) >= pixels ? match : "=s" + pixels;
      if (w !== h || Number(w) >= pixels) return match;
      return "=w" + pixels + "-h" + pixels;
    });
  }
  if (/^https:\/\/c(?:\.sop)?\.saavncdn\.com\//.test(url)) {
    return url.replace(/(?:50x50|150x150)(?=\.(?:jpg|jpeg|png|webp))/i, "500x500");
  }
  if (/^https:\/\/is1-ssl\.mzstatic\.com\//.test(url)) {
    const target = pixels >= 1080 ? 1000 : pixels >= 512 ? 600 : 300;
    return url.replace(/\/(\d+)x\d+(?:bb|bf)?\.(jpg|jpeg|png|webp)$/i, (match, old, ext) => Number(old) >= target ? match : `/${target}x${target}bb.${ext}`);
  }
  if (/^https:\/\/(?:cdn-images|e-cdns-images)\.dzcdn\.net\//.test(url)) {
    const edge = pixels >= 1080 ? 1000 : pixels >= 512 ? 500 : 250;
    return url.replace(/\/(\d+)x\d+(?=-)/, (match, old) => Number(old) >= edge ? match : "/" + edge + "x" + edge);
  }
  if (pixels >= 512 && /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg$/.test(url))
    return url.replace("hqdefault.jpg", "maxresdefault.jpg");
  return url;
}

export function trackCoverUrl(track: { title?: string; artist?: string; coverUrl?: string }, pixels: 256 | 512 | 1080 = 512) {
  return coverSource(bestImage(songImageKey(track), getCanonicalCover(track)), pixels);
}

export function fallbackCover(image: HTMLImageElement) {
  const { original, video } = image.dataset;
  const source = image.src;
  if (source.endsWith("/art/records.jpg")) return;
  if (original && source !== original && source === image.dataset.upgraded) {
    image.src = original;
  } else if (video && /^[\w-]{11}$/.test(video) && !/^(?:sv|au|dz|lc|ar)_/.test(video) && !source.includes("ytimg.com/")) {
    image.src = "https://i.ytimg.com/vi/" + video + "/hqdefault.jpg";
  } else {
    image.src = "/art/records.jpg";
  }
}
