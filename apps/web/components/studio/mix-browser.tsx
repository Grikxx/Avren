import { type ReactNode } from "react";
import { useStudio } from "@/lib/studio";

export function MixBrowser({ children }: { children: ReactNode }) {
  const { page } = useStudio();
  if (page !== "suggestions") return null;
  return (
    <section className="discovery">
      {children}
    </section>
  );
}
