"use client";

import { Activity, Fragment, useCallback, useEffect, useState } from "react";
import { type Track } from "@/lib/catalog";
import { setBarIcons } from "@/lib/android-session";
import { Navigation, TopBar } from "./nav";
import { Player, NowPlaying } from "./player";
import { Collection } from "./collection";
import { Home, Suggestions, Results } from "./browse";
import { Auth, Panels } from "./panels";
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
import "./signin.css";
import { LocalFiles } from "./sound";
import { AndroidBar, AndroidHome, AndroidPlayer, AndroidTabs, RefreshIndicator } from "./android";
import { tabs, useAndroidNavigation } from "./gestures";
import { AppDialogHost } from "./app-dialog";
import "./android.css";
import "./appearance.css";
import "./customize.css";

function Screen() {
  const { ready, motion, theme, design, content, page, toast, music, owner, panel,undoRemove,navigate,client,incognito,phoneSearch } =
    useStudio();
  const android = client === "android";
  const phoneTab = android && tabs.some(tab => tab === page);
  const lightBackground = ready && !!owner && theme === "Paper";
  useEffect(() => {
    if (android) setBarIcons(lightBackground);
  }, [android, lightBackground]);
  const listener = owner + incognito;
  const [daily, saveDaily] = useState<{ listener: string; tracks: Track[] }>();
  const setDaily = useCallback((tracks: Track[]) => {
    if (android) saveDaily({ listener, tracks });
  }, [android, listener]);
  useAndroidNavigation();
  if (!ready || !owner) {
    return (
      <main className={"avren Midnight accent-cherry signin" + (android ? " android" : "")}>
        <section>
          <div className="signin-logo">Avren</div>
          {ready ? <Auth /> : <p role="status">Checking your session…</p>}
        </section>
      </main>
    );
  }
  return (
    <div
      className={
        "avren " +
        (motion ? "motion " : "still ") +
        (music.state.playing ? "spinning " : "") +
        theme + " " +
        Object.entries(design).map(([key, value]) => key + "-" + value.toLowerCase()).join(" ") +
        (music.expanded ? " theater" : "") +
        (android ? " android" : "")
      }
    >
      {android ? <AndroidTabs/> : <Navigation />}
      <div className="workspace" inert={android && music.expanded}>
        {android ? <><AndroidBar/><RefreshIndicator/></> : <><TopBar /><NowPlaying /></>}
        <main ref={content} inert={android && phoneSearch}>
          <div className="page" data-view={page}>
            <Suggestions key={listener} onDaily={setDaily} />
            {phoneTab ? <Fragment key={"tabs-" + listener}>
              {/* Keep tab state and the rendered charts between swipes. Hidden
                  activities defer rendering and disconnect their effects. */}
              <Activity mode={page === "home" ? "visible" : "hidden"}>
                <AndroidHome daily={daily?.listener === listener ? daily.tracks : []}/>
              </Activity>
              <Activity mode={page === "stats" ? "visible" : "hidden"}>
                <Stats/>
              </Activity>
              <Activity mode={page === "library" ? "visible" : "hidden"}>
                <Collection view="library"/>
              </Activity>
            </Fragment> : page !== "suggestions" && <Fragment key={page}>
            {page === "home" ? (
              <Home />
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
            </Fragment>}
          </div>
        </main>
      </div>
      {android ? <AndroidPlayer/> : <Player />}
      {toast && !panel && !music.problem && (
        <div role="status" className="toast">
          {toast}
          {undoRemove && <button onClick={undoRemove}>Undo</button>}
          {toast.startsWith("Following ") && <button onClick={()=>navigate("artists")}>View artists</button>}
        </div>
      )}
      <Panels />
      <AppDialogHost />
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
