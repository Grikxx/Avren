import type { ArtistCredit, Track } from "./catalog";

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

const separator = /,\s+|\s+(?:feat\.?|featuring|ft\.?|&|x)\s+/i;
export function mainArtist(value: string) {
  return value.split(separator)[0]!.trim();
}

export function songArtists(track: Pick<Track, "artist" | "artistId" | "artists">): ArtistCredit[] {
  if (track.artists?.length) return track.artists;
  // Older saved tracks have a single channel ID belonging to the lead credit.
  return track.artist.split(separator).map((name, index) => ({
    name: name.trim(),
    id: index === 0 ? track.artistId : undefined,
  })).filter((artist) => artist.name);
}
