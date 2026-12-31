import type { Track, ReleaseKind } from "./catalog";
import { cleanArtistName, decodeHtmlEntities } from "./canonical";
import { songArtists } from "./credits";
import { groupSongs, sourcesOf, splitVersions, type Readiness } from "./recordings";
import { catalogsOverlap } from "../../api/src/artist-catalog";
import { clientSyntheticId } from "../../api/src/provider-ids";
import { normalizeQuery } from "./fuzzy-search";
import { bestImage } from "./cover";

export type ReleaseInfo = { title: string; id: string; coverUrl: string; year?: string; kind?: ReleaseKind; providerId?: string };
export type ArtistPage = {
  name: string;
  coverUrl?: string;
  description?: string;
  tracks: Track[];
  albums: ReleaseInfo[];
  relatedArtists?: { id: string; name: string; coverUrl: string; source?: string; providerId?: string }[];
  degraded?: boolean;
  aliases?: string[];
  copies?: Track[];
  partial?: boolean;
};

export function artistKey(name: string) {
  return cleanArtistName(name).normalize("NFC").trim().toLowerCase();
}
function releaseKey(item: ReleaseInfo) {
  return [item.kind ?? "album", decodeHtmlEntities(item.title).normalize("NFC").trim().toLowerCase()].join("|");
}

export function mergeReleases(rows: ReleaseInfo[]) {
  const ids = new Map<string, ReleaseInfo>();
  const records = new Map<string, ReleaseInfo[]>();
  const result: ReleaseInfo[] = [];
  for (const item of rows) {
    if (!item.id || !item.title) continue;
    const key = releaseKey(item);
    const matches = records.get(key) ?? [];
    const existing = ids.get(item.id) ?? matches.find(t => !item.year || !t.year || String(item.year) === String(t.year));
    if (existing) {
      existing.year ||= item.year;
      existing.coverUrl = bestImage("release:" + existing.id, existing.coverUrl || item.coverUrl);
      if (existing.coverUrl === "/art/records.jpg") existing.coverUrl = item.coverUrl;
      if (item.id === existing.id) existing.providerId ||= item.providerId;
      continue;
    }
    const row = { ...item };
    ids.set(item.id, row);
    matches.push(row);
    records.set(key, matches);
    result.push(row);
  }
  return result;
}

// Two IDs from different catalogs need independent evidence before their
// profiles are joined. Identical artist names alone are ambiguous.
export function sharedCatalog(a: ArtistPage, b: ArtistPage) {
  if (!artistKey(a.name) || artistKey(a.name) !== artistKey(b.name)) return false;
  return catalogsOverlap(a, b) || a.aliases?.some(id => b.aliases?.includes(id)) === true;
}

export function mergeArtist(a: ArtistPage, b: ArtistPage, verified = false): ArtistPage {
  if (!verified && !sharedCatalog(a, b)) return a;
  const related = new Map<string, NonNullable<ArtistPage["relatedArtists"]>[number]>();
  for (const item of [...(a.relatedArtists ?? []), ...(b.relatedArtists ?? [])]) {
    if (artistKey(item.name) !== artistKey(a.name)) related.set(item.id, item);
  }
  return {
    ...a,
    coverUrl: a.coverUrl && a.coverUrl !== "/art/records.jpg" ? a.coverUrl : b.coverUrl,
    description: a.description || b.description,
    aliases: [...new Set([...(a.aliases ?? []), ...(b.aliases ?? [])])],
    tracks: groupSongs([...a.tracks, ...(a.copies ?? []), ...b.tracks, ...(b.copies ?? [])]),
    copies: undefined,
    partial: a.partial || b.partial,
    degraded: a.degraded && b.degraded,
    albums: mergeReleases([...a.albums, ...b.albums]),
    relatedArtists: [...related.values()],
  };
}

// Scope to one signed-in studio. Name-only credits may use a previously
// visited profile only when there's exactly one candidate.
export class ArtistDirectory {
  constructor(readonly owner: string, readonly privateMode: boolean) {}
  private releases = new Map<string, { at: number; tracks: Track[] }>();
  private details = new Map<string, ReleaseInfo>();
  release(id: string) { return this.details.get(id); }
  getRelease(id: string) {
    const cached = this.releases.get(id);
    if (cached && (Date.now() - cached.at < 15 * 60_000 || !navigator.onLine)) return cached.tracks;
  }
  saveRelease(id: string, tracks: Track[]) {
    if (!tracks.length) return;
    if (this.releases.size >= 256) this.releases.delete(this.releases.keys().next().value!);
    this.releases.set(id, { at: Date.now(), tracks });
  }
  private aliases = new Map<string, string>();
  private pages = new Map<string, ArtistPage>();
  private names = new Map<string, Set<string>>();
  private loadedAt = new Map<string, number>();

  invalidate() { this.releases.clear(); this.loadedAt.clear(); }
  resolve(id: string) { return this.aliases.get(id) ?? id; }
  byName(name: string) {
    const matches = this.names.get(artistKey(name));
    if (matches?.size === 1) return matches.values().next().value;
  }
  ambiguous(name: string) { return (this.names.get(artistKey(name))?.size ?? 0) > 1; }
  get(id: string) { return this.pages.get(this.resolve(id)); }
  fresh(id: string) {
    return Date.now() - (this.loadedAt.get(this.resolve(id)) ?? 0) < 5 * 60_000;
  }

  // A known provider credit takes precedence over free text. A compilation
  // can contain a guest appearance, unrelated songs and same-name artists.
  credited(id: string, name: string, track: Track) {
    const target = this.resolve(id);
    const key = artistKey(name);
    const credits = songArtists(track);
    if (credits.some(c => c.id && this.resolve(c.id) === target)) return true;
    if (!key || this.ambiguous(name)) return false;
    const matches = credits.filter(c => artistKey(c.name) === key);
    if (!matches.length) return artistKey(track.artist) === key && !track.artistId;
    return matches.some(c => !c.id || (!this.get(c.id) && !this.sameProvider(target, c.id!)));
  }

  private sameProvider(a: string, b: string) {
    return a.slice(0, 2) === b.slice(0, 2);
  }

  remember(id: string, page: ArtistPage) {
    const key = artistKey(page.name);
    const matches = this.names.get(key) ?? new Set<string>();
    const aliases = new Set([id, ...(page.aliases ?? [])]);
    let primary = this.resolve(id);
    let catalog = { ...page, tracks: groupSongs([...page.tracks, ...(page.copies ?? [])]), copies: undefined } as ArtistPage;
    for (const other of matches) {
      const old = this.pages.get(other);
      if (!old) continue;
      const explicit = [...aliases].some(alias => this.resolve(alias) === other);
      if (!explicit && (this.sameProvider(id, other) || !sharedCatalog(old, catalog))) continue;
      primary = other;
      catalog = mergeArtist(old, catalog, true);
      break;
    }
    for (const alias of aliases) this.aliases.set(alias, primary);
    matches.add(primary);
    this.names.set(key, matches);
    const albums = mergeReleases(catalog.albums);
    for (const release of albums) {
      this.details.set(release.id, release);
      if (this.details.size > 2048) this.details.delete(this.details.keys().next().value!);
    }
    const profile = { ...catalog, albums };
    this.pages.delete(primary);
    this.pages.set(primary, profile);
    this.loadedAt.set(primary, Date.now());
    if (this.pages.size > 32) {
      const first = this.pages.keys().next().value!;
      this.names.get(artistKey(this.pages.get(first)!.name))?.delete(first);
      this.loadedAt.delete(first);
      this.pages.delete(first);
      for (const [alias, target] of this.aliases) if (target === first) this.aliases.delete(alias);
    }
    return profile;
  }

  // Both the older on-device ID and the API ID may point at the same
  // numeric catalog record. Only register this pair from a provider result.
  providerAlias(id: string, raw: string) {
    if (!/^(sv|dz)_/.test(id) || !/^\d{1,20}$/.test(raw)) return;
    const local = clientSyntheticId(id.startsWith("sv_") ? "sv" : "dz", raw);
    const primary = this.get(local) ? this.resolve(local) : this.resolve(id);
    this.aliases.set(id, primary);
    this.aliases.set(local, primary);
  }
}

// Keep every release association outside the playable track. The same ID
// can appear on a single, the album, and a later compilation.
export function artistRecordings(
  artist: ArtistPage, loaded: Record<string, Track[]>, directory: ArtistDirectory,
  id: string, query: string, ready: Readiness = {},
) {
  const rows = [...artist.tracks];
  const releases = new Map<string, string[]>();
  for (const album of artist.albums) {
    for (const t of loaded[album.id] ?? []) {
      if (!directory.credited(id, artist.name, t)) continue;
      rows.push(t);
      const titles = releases.get(t.id) ?? [];
      titles.push(album.title, t.album ?? "");
      releases.set(t.id, titles);
    }
  }
  const term = normalizeQuery(query);
  const songs = groupSongs(rows, ready).filter(t => !term || sourcesOf(t).some(copy =>
    normalizeQuery([copy.title, copy.artist, copy.album, ...(releases.get(copy.id) ?? [])].join(" ")).includes(term)));
  return splitVersions(songs, query);
}
