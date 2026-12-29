import { useCallback, useEffect, useState } from "react";
import { Close, Logo, Mark, Person } from "../parts/icons";
import { Problem, Sure } from "../parts/parts";
import { list, type Me, me, type Send, SignedOut, signOut } from "./api";
import { Compose } from "./Compose";
import { DetailsPage } from "./Details";
import { keptLinks } from "./keep";
import { SentList } from "./SentList";

type Place = { at: "home" } | { at: "new" } | { at: "send"; id: string };
const here = (): Place => {
  const id = /^\/sends\/([\w-]+)$/.exec(location.pathname)?.[1];
  return id ? { at: "send", id } : location.pathname === "/new" ? { at: "new" } : { at: "home" };
};
/** Wide enough for a list and one open send beside each other. The same number is in app.css. */
const WIDE = matchMedia("(min-width: 1000px)");
const pathOf = (place: Place) => (place.at === "send" ? `/sends/${place.id}` : place.at === "new" ? "/new" : "/");

export function App() {
  const [person, setPerson] = useState<Me | null | undefined>();
  const [failed, setFailed] = useState(false);
  const start = useCallback(() => {
    setFailed(false);
    me().then(setPerson, (e) => (e instanceof SignedOut ? setPerson(null) : setFailed(true)));
  }, []);
  useEffect(start, [start]);

  if (failed) return <main className="notice"><Mark size={52} /><h1>Can't reach Envi</h1><p className="note">Check your connection.</p><button className="button big dark" onClick={start}>Try again</button></main>;
  if (person === undefined) return <Waiting />;
  return person ? <Home person={person} onSignedOut={() => setPerson(null)} /> : <SignIn />;
}

const TRIED = "envi-send-signing-in";
const asked = new URLSearchParams(location.search);
/** This address is the app. What Send is, is explained at envisecrets.com/send, so nobody stops here to read about it. */
function SignIn() {
  const [why] = useState(() => {
    if (asked.has("signed-out")) return "You're signed out";
    if (asked.get("sign-in") === "failed") return "Signing in didn't finish";
    try {
      // Back again already, and still not signed in: the browser may refuse cookies. Don't go round in circles.
      if (Date.now() - Number(sessionStorage.getItem(TRIED)) < 15_000) return "Signing in didn't finish";
      sessionStorage.setItem(TRIED, String(Date.now()));
    } catch { /* It goes round once more at most: the person can stop it. */ }
    location.replace("/sign-in");
    return "";
  });
  if (!why) return <Waiting />;
  return <main className="notice"><Mark size={52} /><h1>{why}</h1><a className="button big accent" href="/sign-in">Sign in</a><a className="link" href="https://envisecrets.com/send">About Envi Send</a></main>;
}
const Waiting = () => <main className="notice" aria-busy="true"><Mark size={52} busy /><span className="hidden">Loading</span></main>;

function Home({ person, onSignedOut }: { person: Me; onSignedOut: () => void }) {
  const [place, setPlace] = useState(here);
  const [sends, setSends] = useState<Send[] | null>(null);
  const [links, setLinks] = useState(new Map<string, string>());
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState("");
  const [menu, setMenu] = useState(false);

  const go = useCallback((next: Place) => {
    if (pathOf(next) !== location.pathname) history.pushState(null, "", pathOf(next));
    setPlace(next);
    setMenu(false);
    // Beside a list, the list stays where it is.
    if (!WIDE.matches || next.at === "new") scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const back = () => setPlace(here());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  // A file dropped beside the form would make the browser leave this page to show it.
  useEffect(() => {
    const stay = (e: DragEvent) => e.preventDefault();
    addEventListener("dragover", stay);
    addEventListener("drop", stay);
    return () => { removeEventListener("dragover", stay); removeEventListener("drop", stay); };
  }, []);

  const failed = useCallback((e: unknown) => { if (e instanceof SignedOut) onSignedOut(); else setProblem("Your sends didn't load."); }, [onSignedOut]);
  const load = useCallback(async () => {
    try {
      const [page, kept] = await Promise.all([list(), keptLinks()]);
      setSends(page.sends);
      setLinks(kept);
      setMore(page.more);
      setProblem("");
    } catch (e) {
      failed(e);
    }
  }, [failed]);
  // Someone may have opened something in the meantime.
  useEffect(() => {
    void load();
    const look = () => document.visibilityState === "visible" && void load();
    addEventListener("visibilitychange", look);
    return () => removeEventListener("visibilitychange", look);
  }, [load]);
  const older = () => list(sends!.at(-1)!.id).then((page) => { setSends([...sends!, ...page.sends]); setMore(page.more); }, failed);
  // The first send makes the list appear. The new link has to stay on the screen all the same.
  const sent = () => {
    if (place.at === "home") { history.replaceState(null, "", "/new"); setPlace({ at: "new" }); }
    void load();
  };

  // With nothing sent yet there is no list to look at.
  const first = sends?.length === 0 && place.at !== "send";
  const at = first ? "new" : place.at;
  return (
    <div className="app" data-at={at}>
      <header className="top">
        <button className="home" aria-label="Your sends" onClick={() => go({ at: "home" })}><Logo /></button>
        {!first && sends && (
          <nav className="tabs" aria-label="Pages">
            <button aria-current={at === "new" ? "page" : undefined} onClick={() => go({ at: "new" })}>New send</button>
            <button aria-current={at !== "new" ? "page" : undefined} onClick={() => go({ at: "home" })}>Sent</button>
          </nav>
        )}
        <button className="icon" aria-label="Your account" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <Close /> : <Person />}</button>
        {menu && (
          <div className="menu">
            <p><b>{person.username ?? "Signed in"}</b><br /><span className="note">{person.email}</span></p>
            <Sure label="Sign out" question="After you sign out, this browser forgets your links. They keep working, but you can't copy them here again." yes="Sign out" onYes={() => void signOut()} />
          </div>
        )}
      </header>

      {at === "new" ? <main className="main"><Compose first={first} onBack={() => go({ at: "home" })} onSent={sent} onDetails={(id) => go({ at: "send", id })} onSignedOut={onSignedOut} /></main> : (
        <div className="sent">
          <SentList sends={sends} links={links} chosen={place.at === "send" ? place.id : null} more={more} problem={problem} onOpen={(id) => go({ at: "send", id })} onNew={() => go({ at: "new" })} onOlder={older} onRetry={load} />
          {place.at === "send" && (
            <main className="main">
              <DetailsPage key={place.id} id={place.id} onBack={() => go({ at: "home" })} onChanged={load} onGone={() => { void load(); go({ at: "home" }); }} onSignedOut={onSignedOut} />
            </main>
          )}
        </div>
      )}
    </div>
  );
}
