import { useCallback, useEffect, useState } from "react";
import { Close, Env, File, Key, Logo, Mark, Person, Text } from "../parts/icons";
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
  if (person === undefined) return <main className="notice" aria-busy="true"><Mark size={52} busy /><span className="hidden">Loading</span></main>;
  return person ? <Home person={person} onSignedOut={() => setPerson(null)} /> : <Welcome />;
}

function Welcome() {
  const failed = new URLSearchParams(location.search).get("sign-in") === "failed";
  return (
    <main className="welcome">
      <header><Logo /><nav aria-label="More"><a href="https://github.com/envilabs/send">Code</a><a className="button dark" href="/sign-in">Sign in</a></nav></header>
      <div className="welcome-mark"><Mark size={260} /></div>
      <div className="welcome-text">
        <h1>Send a password without leaving it in the chat</h1>
        <p>Envi Send locks it in your browser and gives you a link. Only the people you choose can open it, and it stops working when you say.</p>
        <ul className="welcome-kinds"><li><Key />Logins</li><li><Env />.env files</li><li><File />Files up to 25 MB</li><li><Text />Text</li></ul>
        {failed && <Problem>Signing in didn't work. Try again.</Problem>}
        <div className="buttons"><a className="button big accent" href="/sign-in">Sign in to send</a></div>
        <p className="note">Free with an Envi account. The people you send to don't need one.</p>
      </div>
      <Picture />
    </main>
  );
}

const SHOWN = ["DATABASE_URL", "REDIS_URL", "STRIPE_KEY", "SESSION_SECRET", "RESEND_API_KEY"];
/** Both ends of a send, for wide screens. Decoration: every name in it is made up. */
const Picture = () => (
  <div className="picture" aria-hidden="true">
    <div className="pic pic-you">
      <small>You</small>
      <div className="pic-kinds"><span><Text />Text</span><span><Key />Login</span><span data-on=""><Env />.env</span><span><File />File</span></div>
      <div className="pic-env">{SHOWN.map((name) => <p key={name}><b>{name}</b>=<i>{"•".repeat(name.length + 4)}</i></p>)}</div>
      <div className="pic-row"><span className="pic-person">ben@example.com</span><span>Once, for 24 hours</span></div>
    </div>
    <div className="pic-link"><Mark size={30} busy /><code>share.envisecrets.com/s/q3J9xVb</code><b>Copied</b></div>
    <div className="pic pic-ben">
      <small>Ben</small>
      <p>Your code</p>
      <div className="pic-code">{[..."418205"].map((digit, i) => <b key={i}>{digit}</b>)}</div>
      <span className="pic-reveal">Reveal</span>
    </div>
  </div>
);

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
