import { type ReactNode } from "react";
import { useStudio } from "@/lib/studio";

export function MixBrowser({ children }: { children: ReactNode }) {
  const { page } = useStudio();
  if (page !== "suggestions") return null;
  return (
    <section className="discovery">
      <header className="discover-head">
        <h1>Suggestions</h1>
      </header>
      {children}
    </section>
  );
}
