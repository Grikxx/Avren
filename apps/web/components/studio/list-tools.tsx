import { useState } from "react";
import { type Track } from "@/lib/catalog";
import { filterTracks, sorts } from "@/lib/media-library";

export function useFilter(items: Track[]) {
  const [text, find] = useState("");
  const [sort, change] = useState<string>(sorts[0]);
  const filtered = filterTracks(items, text, sort);
  const tools = (
    <div className="compact list-tools">
      <input
        type="search"
        value={text}
        aria-label="Filter songs"
        placeholder="Filter songs"
        onChange={(e) => find(e.target.value)}
      />
      <select
        aria-label="Sort songs"
        value={sort}
        onChange={(e) => change(e.target.value)}
      >
        {sorts.map((name) => (
          <option key={name} value={name}>
            {name === "Original order" ? "Original" : name}
          </option>
        ))}
      </select>
    </div>
  );
  return { filtered, tools, custom: !!text || sort !== sorts[0] };
}
export function usePages<T>(list: T[], size = 100) {
  const [page, setPage] = useState(0);
  const last = Math.max(0, Math.ceil(list.length / size) - 1);
  const n = Math.min(last, page);
  const first = n * size;
  const rows = list.slice(first, first + size);
  const pager = last > 0 && (
    <div className="compact pager">
      <button
        title="Previous page"
        disabled={n === 0}
        onClick={() => setPage(n - 1)}
      >
        ‹
      </button>
      <select
        aria-label="Song range"
        value={n}
        onChange={(e) => setPage(+e.target.value)}
      >
        {Array.from({ length: last + 1 }, (_, i) => (
          <option key={i} value={i}>
            {i * size + 1}–{Math.min((i + 1) * size, list.length)}
          </option>
        ))}
      </select>
      <small>of {list.length}</small>
      <button
        title="Next page"
        disabled={n === last}
        onClick={() => setPage(n + 1)}
      >
        ›
      </button>
    </div>
  );
  return { first, rows, pager };
}
