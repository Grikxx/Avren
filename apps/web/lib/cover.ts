import { getCanonicalCover } from "./canonical";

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
    return url.replace(/\/\d+x\d+(?:bb|bf)?\.(jpg|jpeg|png|webp)$/i, `/${target}x${target}bb.$1`);
  }
  if (pixels >= 512 && /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg$/.test(url))
    return url.replace("hqdefault.jpg", "maxresdefault.jpg");
  return url;
}

export function trackCoverUrl(track: { title?: string; artist?: string; coverUrl?: string }, pixels: 256 | 512 | 1080 = 512) {
  return coverSource(getCanonicalCover(track), pixels);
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
