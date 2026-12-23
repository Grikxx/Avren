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
  if (pixels >= 512 && /^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg$/.test(url))
    return url.replace("hqdefault.jpg", "maxresdefault.jpg");
  return url;
}

export function fallbackCover(image: HTMLImageElement) {
  const { original, video } = image.dataset;
  const source = image.src;
  if (original && source !== original && source === image.dataset.upgraded) {
    image.src = original;
  } else if (video && /^[\w-]{11}$/.test(video) && !source.includes("ytimg.com/")) {
    image.src = "https://i.ytimg.com/vi/" + video + "/hqdefault.jpg";
  } else {
    image.src = "/art/records.jpg";
  }
}
