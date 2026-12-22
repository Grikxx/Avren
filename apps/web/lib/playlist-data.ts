import type { Track } from "./catalog";

export type Credit = Pick<Track, "title" | "artist" | "duration"> & {
  spotifyTrack?: string;
};
export type ImportList = { name: string; credits: Credit[]; missing: string[] };
export function pastedTracks(text: string): ImportList {
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((s) => s.trim());
  const credits: Credit[] = [];
  const missing: string[] = [];
  for (const line of lines) {
    const id = line
      .trim()
      .match(
        /^(?:spotify:track:|https:\/\/open\.spotify\.com\/(?:intl-[\w-]+\/)?track\/)([\da-zA-Z]{22})(?:[?#].*)?$/,
      )?.[1];
    if (id)
      credits.push({
        spotifyTrack: id,
        title: id,
        artist: "Spotify",
        duration: 0,
      });
    else missing.push(line.slice(0, 100));
  }
  return { name: "From Spotify", credits, missing };
}

function asCredit(
  title: unknown,
  artist: unknown,
  ms: unknown,
): Credit | undefined {
  if (
    typeof title !== "string" ||
    typeof artist !== "string" ||
    !title.trim() ||
    !artist.trim()
  )
    return;
  return {
    title: title.trim().slice(0, 150),
    artist: artist.trim().slice(0, 100),
    duration: Math.max(0, Math.round(Number(ms) / 1000) || 0),
  };
}
export async function parsePlaylistFile(
  filename: string,
  contents: string,
): Promise<ImportList[]> {
  if (/\.json$/i.test(filename)) {
    const raw = JSON.parse(contents);
    if (!Array.isArray(raw?.playlists))
      throw new Error("Choose Spotify’s Playlist JSON file.");
    return raw.playlists
      .map(
        (playlist: {
          name: string;
          items: { track?: { trackName?: string; artistName?: string } }[];
        }) => {
          const credits: Credit[] = [];
          const missing: string[] = [];
          for (const { track } of playlist.items) {
            const song = asCredit(track?.trackName, track?.artistName, 0);
            if (song) credits.push(song);
            else missing.push("Unavailable or non-music entry");
          }
          return {
            name: String(playlist.name || "Spotify playlist").slice(0, 50),
            credits,
            missing,
          };
        },
      )
      .filter((list: ImportList) => list.credits.length);
  }
  const { parse } = await import("csv-parse/browser/esm/sync");
  const rows: Record<string, string>[] = parse(contents, {
    bom: true,
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
  const credits: Credit[] = [];
  const missing: string[] = [];
  for (const row of rows) {
    const song = asCredit(
      row["Track Name"] ?? row.Title ?? row.title,
      row["Artist Name(s)"] ?? row["Artist Name"] ?? row.Artist ?? row.artist,
      row["Duration (ms)"] ?? row["Duration Ms"],
    );
    if (song) credits.push(song);
    else missing.push("Missing artist or title");
  }
  if (!credits.length)
    throw new Error("Include a Track Name and Artist Name column.");
  return [
    { name: filename.replace(/\.csv$/i, "").slice(0, 50), credits, missing },
  ];
}

export function playlistCSV(tracks: Track[]) {
  function cell(s: string) {
    const value = /^\s*[=+@-]/.test(s) ? "'" + s : s;
    return '"' + value.replaceAll('"', '""') + '"';
  }
  return [
    "Track Name,Artist Name,Duration (ms),URL",
    ...tracks.map((t) =>
      [
        cell(t.title),
        cell(t.artist),
        t.duration * 1000,
        cell("https://youtu.be/" + t.id),
      ].join(","),
    ),
  ].join("\r\n");
}
