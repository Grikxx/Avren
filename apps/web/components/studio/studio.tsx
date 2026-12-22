"use client";

import { Navigation, TopBar } from "./nav";
import { Player, NowPlaying } from "./player";
import { Collection } from "./collection";
import { Home, Suggestions, Results } from "./browse";
import { Panels } from "./panels";
import { StudioProvider, useStudio } from "@/lib/studio";
import { Downloads } from "./downloads";
import { Stats } from "./stats";
import { SharedPage } from "./social";
import { Chat, Admin } from "./community";
import "./community.css";
import "./studio.css";
import "./dialogs.css";
import "./design.css";
import "./discovery.css";
import "./stats.css";
import { LocalFiles } from "./sound";

function Screen() {
  const { motion, theme, design, content, page, toast, music, owner, panel,undoRemove,navigate } =
    useStudio();
  return (
    <div
      className={
        "avren " +
        (motion ? "motion " : "still ") +
        (music.state.playing ? "spinning " : "") +
        theme + " " +
        Object.entries(design).map(([key, value]) => key + "-" + value.toLowerCase()).join(" ") +
        (music.expanded ? " theater" : "")
      }
    >
      <Navigation />
      <div className="workspace">
        <TopBar />
        <NowPlaying />
        <main ref={content}>
          <div className="page" key={page}>
            {page === "home" ? (
              <Home />
            ) : page === "suggestions" ? (
              <Suggestions key={owner} />
            ) : page === "stats" ? (
              <Stats key={owner}/>
            ) : page === "search" ? (
              <Results />
            ) : page === "chat" ? (
              <Chat key={owner} />
            ) : page.startsWith("share-") ? (
              <SharedPage key={owner} />
            ) : page === "downloads" ? (
              <Downloads key={owner} />
            ) : page === "local" ? (
              <LocalFiles key={owner} />
            ) : page === "admin" ? (
              <Admin />
            ) : (
              <Collection />
            )}
          </div>
        </main>
      </div>
      <Player />
      {toast && !panel && !music.problem && (
        <div role="status" className="toast">
          {toast}
          {undoRemove && <button onClick={undoRemove}>Undo</button>}
          {toast.startsWith("Following ") && <button onClick={()=>navigate("artists")}>View artists</button>}
        </div>
      )}
      <Panels />
    </div>
  );
}
export function Studio({ start = "home" }: { start?: string }) {
  return (
    <StudioProvider start={start}>
      <Screen />
    </StudioProvider>
  );
}
