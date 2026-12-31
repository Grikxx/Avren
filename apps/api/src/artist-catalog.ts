// Shared by the API and on-device artist pages. No provider requests here.
const key = (s: string) => s.normalize("NFKC").toLowerCase()
  .replace(/&amp;/gi, "&").replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
const lead = (s: string) => s.split(/,|\s+(?:&|x|feat\.?|ft\.?|featuring|with)\s+/i)[0]!.trim();

type Credit = { id?: string | number; name?: string };
export function ownsRelease(id: string, name: string, credit?: Credit) {
  if (credit?.id) return String(credit.id) === id;
  const artist = credit?.name?.replace(/&amp;/gi, "&").trim();
  return !!artist && !!key(name) && (key(artist) === key(name) || key(lead(artist)) === key(name));
}

type Credits = string | Credit[];
type ArtistMap = { primary_artists?: Credits };
export type SaavnAlbum = {
  albumid?: string; id?: string; title?: string; album?: string; name?: string;
  year?: string; image?: string; imageUrl?: string; numSongs?: number | string;
  primary_artists_id?: string; primaryArtistsIds?: string;
  primary_artists?: Credits; primaryArtists?: Credits; artistMap?: ArtistMap;
  artist?: string | Credit; artists?: Credits; more_info?: ArtistMap & { artistMap?: ArtistMap };
};

// topAlbums includes guest appearances. Only the album's own credits count.
export function saavnReleases(albums: SaavnAlbum[], id: string, name: string) {
  const seen = new Set<string>();
  return albums.filter(a => {
    const credits = a.artistMap?.primary_artists ?? a.more_info?.artistMap?.primary_artists ??
      a.primary_artists ?? a.primaryArtists ?? a.more_info?.primary_artists ?? a.artist ?? a.artists;
    const first = Array.isArray(credits) ? credits[0] : credits;
    const owner = typeof first === "string" ? { name:first } : first;
    const artistId = String(a.primary_artists_id || a.primaryArtistsIds || "").split(",")[0]!.trim() || owner?.id;
    const title = key(a.title || a.album || a.name || "");
    const edition = title + "|" + (a.year || "");
    if (!title || !(a.albumid || a.id) || seen.has(edition) ||
        !ownsRelease(id, name, { id:artistId, name:owner?.name })) return false;
    seen.add(edition);
    return true;
  });
}

type Song = { id: string; title: string; artist: string; duration?: number };
type Catalog = {
  name?: string;
  tracks: Song[];
  albums: { id: string; title: string; year?: string; kind?: string }[];
};

// A provider's name search can return a different artist with exactly the
// same name. Require independent evidence before importing any of its data.
export function catalogsOverlap(a: Catalog, b: Catalog) {
  const artist = (name = "") => key(name.replace(/(?:\s*-\s*Topic|VEVO)$/i, ""));
  if (!artist(a.name) || artist(a.name) !== artist(b.name)) return false;
  if (a.albums.some(x => b.albums.some(y => x.id === y.id ||
    (x.year && x.year === y.year && (x.kind ?? "album") === (y.kind ?? "album") &&
      key(x.title) === key(y.title))))) return true;
  const title = (t: Song) => key(t.title.replace(/[[(](?:official\s+)?(?:music\s+)?(?:audio|video|lyrics?)[\])]/gi, ""));
  return a.tracks.some(x => b.tracks.some(y => x.id === y.id ||
    (x.duration && y.duration && Math.abs(x.duration - y.duration) <= 3 &&
      artist(lead(x.artist)) === artist(lead(y.artist)) && title(x) === title(y))));
}

export function artistSongs<T extends Song>(tracks: T[]) {
  const ids = new Set<string>();
  const recordings = new Map<string, { credits: string[]; duration?: number }[]>();
  return tracks.filter(t => {
    if (ids.has(t.id)) return false;
    ids.add(t.id);
    const credits = t.artist.replace(/(?:\s*-\s*Topic|VEVO)$/i, "")
      .split(/,|\s+(?:&|x|feat\.?|ft\.?|featuring)\s+/i).map(key).filter(Boolean);
    const guest = t.title.match(/[[(](?:feat\.?|ft\.?|featuring|with)\s+([^\])]+)/i)?.[1];
    if (guest && !credits.includes(key(guest))) credits.push(key(guest));
    // Ignore upload labels and guest formatting, keeping remix/live/acoustic titles distinct.
    const parts = t.title.split(/\s+[-–—]\s+/);
    if (parts.length > 1 && key(parts[0]!) === credits[0]) parts.shift();
    const title = key(parts.join(" ")
      .replace(/[[(]\s*(?:(?:official\s+)?(?:music\s+)?(?:audio|video|lyrics?|lyric video|visuali[sz]er)|(?:feat\.?|ft\.?|featuring|with|from)\s+[^)\]]*)[\])]/gi, "")
      .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, ""));
    if (!title) return true;
    const versions = recordings.get(title) ?? [];
    if (versions.some(other => t.duration && other.duration && Math.abs(t.duration - other.duration) <= 3 &&
          (other.credits[0] === credits[0] ||
            (credits.length > 1 && other.credits.length === credits.length && other.credits.every(a => credits.includes(a)))))) return false;
    versions.push({ credits, duration:t.duration });
    recordings.set(title, versions);
    return true;
  });
}
