import type { Track } from "./catalog";

export async function describeFile(file: File) {
  const name = file.name.replace(/\.[^.]+$/, "");
  const [artist, ...parts] = name.split(" - ");
  const track: Track = {
    id: "file:" + file.name + "-" + file.size + "-" + file.lastModified,
    artist: parts.length ? artist! : "On this device",
    title: parts.length ? parts.join(" - ") : name,
    duration: 0,
    coverUrl: "/art/records.jpg",
  };
  let lyrics = "";
  try {
    const { parseBlob, selectCover } = await import("music-metadata");
    const { common, format } = await parseBlob(file, { duration: true });
    track.title = common.title?.trim() || track.title;
    track.artist = common.artist?.trim() || track.artist;
    track.album = common.album?.trim();
    track.duration =
      format.duration && Number.isFinite(format.duration)
        ? Math.round(format.duration)
        : 0;
    lyrics = common.lyrics?.[0]?.text?.slice(0, 40000) || "";
    const art = selectCover(common.picture);
    if (
      art &&
      /^image\/(?:png|jpeg|webp)$/i.test(art.format) &&
      art.data.length <= 8_000_000
    ) {
      const blob = new Blob([new Uint8Array(art.data)], { type: art.format });
      const image = await createImageBitmap(blob, {
        resizeWidth: 480,
        resizeHeight: 480,
        resizeQuality: "high",
      });
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 480;
      const context = canvas.getContext("2d");
      if (context) {
        context.drawImage(image, 0, 0);
        track.coverUrl = canvas.toDataURL("image/jpeg", 0.86);
      }
      image.close();
    }
  } catch {
    /* Keep filename metadata when a tag or artwork is unreadable. */
  }
  return { track, lyrics };
}

export type Curve = { name: string; eq: number[]; preamp: number };
export function curves(data: unknown): Curve[] {
  if (!Array.isArray(data) || data.length > 32)
    throw new Error("Choose a file with up to 32 presets.");
  return data.map((item) => {
    if (
      !item ||
      typeof item.name !== "string" ||
      !item.name.trim() ||
      item.name.length > 40 ||
      !Array.isArray(item.eq) ||
      item.eq.length !== 10 ||
      !item.eq.every(
        (n: unknown) =>
          typeof n === "number" && Number.isFinite(n) && n >= -12 && n <= 12,
      ) ||
      !Number.isFinite(item.preamp) ||
      item.preamp < -12 ||
      item.preamp > 6
    )
      throw new Error("Invalid equalizer preset.");
    return { name: item.name.trim(), eq: item.eq, preamp: item.preamp };
  });
}
export const sorts = [
  "Original order",
  "Title",
  "Artist",
  "Album",
  "Longest first",
  "Shortest first",
  "Reverse order",
] as const;
export function filterTracks(items: Track[], query: string, sort: string) {
  const q = query.trim().toLowerCase();
  const list = items.filter((t) =>
    [t.title, t.artist, t.album].join(" ").toLowerCase().includes(q),
  );
  if (sort === "Reverse order") return list.reverse();
  if (sort === "Longest first")
    return list.sort((a, b) => b.duration - a.duration);
  if (sort === "Shortest first")
    return list.sort((a, b) => a.duration - b.duration);
  if (sort === "Artist" || sort === "Title" || sort === "Album") {
    const key =
      sort === "Artist" ? "artist" : sort === "Title" ? "title" : "album";
    return list.sort((a, b) =>
      (a[key] ?? "").localeCompare(b[key] ?? "", undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    );
  }
  return list;
}
