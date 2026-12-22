// Build the same sleeve in the editor, library and shared links, even offline.
// Only numbers and palette constants enter the SVG, never user-supplied text.
const palettes = [
  ["#190d24", "#7d163d", "#ff3356", "#ff9575", "#fff5c6"],
  ["#130e31", "#3d2398", "#9463ff", "#f1a1eb", "#ffe9ca"],
  ["#081a37", "#16438e", "#188dcc", "#63f4df", "#fff5be"],
  ["#221129", "#912548", "#fa572a", "#ffb53f", "#fff2d1"],
  ["#091e25", "#16594f", "#19bca1", "#d6f378", "#fffced"],
  ["#1e1436", "#413db4", "#597dff", "#ff7c9e", "#ffe0aa"],
  ["#210c1c", "#8b1750", "#ec3282", "#ff858a", "#fff2eb"],
];

export function playlistArtwork(name: string) {
  let seed = 2166136261;
  for (const ch of name.trim().normalize()) {
    seed = Math.imul(seed ^ ch.codePointAt(0)!, 16777619) >>> 0;
  }
  const [ink, shade, mid, bright, light] = palettes[seed % palettes.length]!;
  const style = (seed >>> 8) % 3;
  const x = 65 + ((seed >>> 12) % 126);
  const y = 85 + ((seed >>> 20) % 54);
  const turn = (seed % 116) - 58;
  const repeat = (n: number, draw: (i: number) => string) =>
    Array.from({ length: n }, (_, i) => draw(i)).join("");

  let motif: string;
  if (style === 0) {
    // A sunset over a sequence of ridges.
    const colors = [bright, mid, shade, ink];
    motif = `<circle cx="${x}" cy="${y}" r="${32 + seed % 38}" fill="${light}"/>` +
      repeat(6, (i) => {
        const level = y + 14 + i * 23;
        const bend = Math.round(Math.sin(turn + i) * 80);
        return `<path d="M-5 ${level + bend} Q80 ${level - bend} 143 ${level} T265 ${level - bend} V260 H-5Z" fill="${colors[Math.min(i, 3)]}" opacity="${i < 4 ? .83 : .5}"/>`;
      });
  } else if (style === 1) {
    // An elliptical tunnel. Vary the off-centre vanishing point and tilt.
    motif = `<g transform="rotate(${turn} 128 128)" stroke="url(#foil)" fill="none">` +
      repeat(24, (i) => {
        const t = i / 24;
        return `<ellipse cx="${Math.round(128 + (x - 128) * t)}" cy="${Math.round(128 + (y - 100) * t)}" rx="${194 - 8 * i}" ry="${124 - i * 5}" stroke-width="${(1.2 + t * 3).toFixed(1)}"/>`;
      }) + "</g>";
  } else {
    // Flowing lines fan out around a common crossing.
    motif = `<g transform="rotate(${turn} 128 128)" fill="none" stroke="url(#foil)">` +
      repeat(31, (i) =>
        `<path d="M-90 ${i * 13 - 80} C${x} ${320 - 9 * i} ${y} ${-120 + i * 9} 340 ${75 + 9 * i}" stroke-width="${1 + (i % 6) * .6}"/>`
      ) + "</g>";
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="512" height="512">
    <defs>
      <radialGradient id="sky" cx="${x / 256}" cy="${y / 256}" r=".84">
        <stop stop-color="${style ? ink : light}"/><stop offset=".45" stop-color="${style ? shade : mid}"/><stop offset="1" stop-color="${ink}"/>
      </radialGradient>
      <linearGradient id="foil" x2="1" y2=".3">
        <stop stop-color="${mid}"/><stop offset=".42" stop-color="${light}"/><stop offset=".72" stop-color="${bright}"/><stop offset="1" stop-color="${mid}"/>
      </linearGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h256v256H0z"/>${motif}
  </svg>`;
  return "data:image/svg+xml," + encodeURIComponent(svg);
}
