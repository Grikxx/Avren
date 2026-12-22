// Remove upload labels, but keep differences such as live, acoustic and remix.
export function cleanCredits({
  title,
  artist,
}: {
  title: string;
  artist: string;
}) {
  artist = artist.replace(/(?:\s*-\s*Topic|VEVO)$/i, "").trim();
  title = title
    .replace(
      /[[(](?:official\s+)?(?:music\s+|visual\s+)?(?:lyrics?|audio|video|visuali[sz]er|lyric video)(?:\s+(?:hd|4k|video))?[\])]/gi,
      "",
    )
    .replace(/\s*[[(](?:feat\.?|ft\.)\s+[^\])]*[\])]/gi, "")
    .replace(/\s+(?:feat\.?|ft\.)\s+.*$/i, "")
    .trim();
  const split = title.split(/\s+[-–—]\s+/);
  if (split.length > 1 && normalized(split[0]!) === normalized(artist))
    title = split.slice(1).join(" - ");
  return { title, artist };
}

export function normalized(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
}

export function mainArtist(value: string) {
  return value.split(/,\s+|\s+(?:feat\.?|ft\.|&|x)\s+/i)[0]!.trim();
}
