"use client";

import { Navigation, TopBar } from "./nav";
import { Player, NowPlaying } from "./player";
import { Collection } from "./collection";
import { Home, Suggestions, Results } from "./browse";
import { Panels } from "./panels";
import { StudioProvider, useStudio } from "@/lib/studio";
import { Downloads } from "./downloads";
import { SharedPage } from "./social";
import { Chat, Admin } from "./community";
import "./community.css";
import { LocalFiles } from "./sound";

function Screen() {
  const { motion, theme, content, page, toast, music, owner, panel } =
    useStudio();
  return (
    <div
      className={
        "avren " +
        (motion ? "motion " : "still ") +
        (music.state.playing ? "spinning " : "") +
        theme +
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
              <Suggestions />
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
      {toast && panel !== "jam" && !music.problem && (
        <div role="status" className="toast">
          {toast}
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
