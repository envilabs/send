import { useCallback, useEffect, useState } from "react";
import { Close, Env, File, Key, Logo, Mark, Person, Plus, Text } from "../parts/icons";
import { Problem, Sure } from "../parts/parts";
import { list, type Me, me, type Send, SignedOut, signOut } from "./api";
import { Compose } from "./Compose";
import { DetailsPage } from "./Details";
import { STATUS, when } from "./words";

type Place = { at: "home" } | { at: "new" } | { at: "send"; id: string };
const here = (): Place => {
  const id = /^\/sends\/([\w-]+)$/.exec(location.pathname)?.[1];
  return id ? { at: "send", id } : location.pathname === "/new" ? { at: "new" } : { at: "home" };
};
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
      <header><Logo /></header>
      <div className="welcome-mark"><Mark size={260} /></div>
      <div className="welcome-text">
        <h1>Send a password without leaving it in the chat</h1>
        <p>Envi Send locks it in your browser and gives you a link. Only the people you choose can open it, and it stops working when you say.</p>
        <ul className="welcome-kinds"><li><Key />Logins</li><li><Env />.env files</li><li><File />Files up to 25 MB</li><li><Text />Text</li></ul>
        {failed && <Problem>Signing in didn't work. Try again.</Problem>}
        <div className="buttons"><a className="button big accent" href="/sign-in">Sign in to send</a></div>
        <p className="note">Free with an Envi account. The people you send to don't need one.</p>
      </div>
    </main>
  );
}

function Home({ person, onSignedOut }: { person: Me; onSignedOut: () => void }) {
  const [place, setPlace] = useState(here);
  const [sends, setSends] = useState<Send[] | null>(null);
  const [more, setMore] = useState(false);
  const [problem, setProblem] = useState("");
  const [menu, setMenu] = useState(false);

  const go = useCallback((next: Place) => {
    if (pathOf(next) !== location.pathname) history.pushState(null, "", pathOf(next));
    setPlace(next);
    setMenu(false);
    scrollTo(0, 0);
  }, []);
  useEffect(() => {
    const back = () => setPlace(here());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);

  const failed = useCallback((e: unknown) => { if (e instanceof SignedOut) onSignedOut(); else setProblem("Your sends didn't load."); }, [onSignedOut]);
  const load = useCallback(async () => {
    try {
      const page = await list();
      setSends(page.sends);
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
  // The first send makes the list appear. The new link has to stay on the screen all the same.
  const sent = () => {
    if (place.at === "home") { history.replaceState(null, "", "/new"); setPlace({ at: "new" }); }
    void load();
  };
  const older = () => list(sends!.at(-1)!.id).then((page) => { setSends([...sends!, ...page.sends]); setMore(page.more); }, failed);

  // With nothing sent yet there is no list to look at.
  const first = sends?.length === 0 && place.at !== "send";
  const at = first ? "new" : place.at;
  return (
    <div className="app" data-at={at} data-first={first || undefined}>
      <header className="top">
        <button className="home" aria-label="Your sends" onClick={() => go({ at: "home" })}><Logo /></button>
        <button className="icon" aria-label="Your account" aria-expanded={menu} onClick={() => setMenu(!menu)}>{menu ? <Close /> : <Person />}</button>
        {menu && (
          <div className="menu">
            <p><b>{person.username ?? "Signed in"}</b><br /><span className="note">{person.email}</span></p>
            <Sure label="Sign out" question="After you sign out, this browser forgets your links. They keep working, but you can't copy them here again." yes="Sign out" onYes={() => void signOut()} />
          </div>
        )}
      </header>

      <nav className="side" aria-label="Your sends">
        <button className="button big accent new" onClick={() => go({ at: "new" })}><span><Plus />New send</span></button>
        {problem && <div className="side-problem"><Problem>{problem}</Problem><button className="button" onClick={load}>Try again</button></div>}
        {sends === null && !problem && <ul className="list" aria-busy="true">{[1, 2, 3].map((n) => <li key={n} className="ghost" />)}</ul>}
        <ul className="list">
          {sends?.map((s) => (
            <li key={s.id}>
              <button className="row" aria-current={place.at === "send" && place.id === s.id} onClick={() => go({ at: "send", id: s.id })}>
                <span className="row-top"><b>{s.label}</b><span className="status" data-is={s.status}>{STATUS[s.status]}</span></span>
                <span className="row-about"><span>{s.mode === "open" ? "Anyone with the link" : s.emails.length > 1 ? `${s.emails[0]} and ${s.emails.length - 1} more` : s.emails[0]}</span><span>{when(s)}</span></span>
              </button>
            </li>
          ))}
        </ul>
        {more && <button className="button older" onClick={older}>Show older ones</button>}
      </nav>

      <main className="main">
        {at === "send" && place.at === "send"
          ? <DetailsPage key={place.id} id={place.id} onBack={() => go({ at: "home" })} onChanged={load} onGone={() => { void load(); go({ at: "home" }); }} onSignedOut={onSignedOut} />
          : <Compose first={first} onBack={() => go({ at: "home" })} onSent={sent} onDetails={(id) => go({ at: "send", id })} onSignedOut={onSignedOut} />}
      </main>
    </div>
  );
}
