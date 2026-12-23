import { ArrowUpRight } from "lucide-react";
import type { SearchCategory } from "@/lib/catalog";
import { useStudio } from "@/lib/studio";

const topics = {
  song: [["Late night R&B", "weeknd"], ["Indie rock", "guitar"], ["Electronic", "concert"], ["Acoustic", "happier"]],
  artist: [["The Weeknd", "weeknd"], ["Billie Eilish", "billie"], ["Tame Impala", "tame"], ["SZA", "sos"]],
  album: [["After Hours", "hours"], ["Currents", "currents"], ["Blonde", "blonde"], ["SOS", "sos"]],
  playlist: [["Road trip", "horizon"], ["Deep focus", "hard"], ["Dance hits", "concert"], ["Slow mornings", "house"]],
  ep: [["Indie pop", "tame"], ["Acoustic", "guitar"], ["Electronic", "concert"], ["R&B", "records"]],
  podcast: [["True crime", "hard"], ["Culture", "records"], ["Music", "concert"], ["Comedy", "guitar"]],
} as const;

export function Explore({ category }: { category: SearchCategory }) {
  const { setCategory, setQuery, navigate, page } = useStudio();
  const key = category === "all" ? "song" : category;
  return (
    <div className="explore-grid">
      {topics[key].map(([name, img]) => (
        <button key={name} onClick={() => {
          setCategory(category);
          setQuery(name);
          if (page !== "search") navigate("search");
        }}>
          <img alt="" src={"/art/" + img + ".jpg"} draggable={false} />
          <b>{name}</b><ArrowUpRight />
        </button>
      ))}
    </div>
  );
}
