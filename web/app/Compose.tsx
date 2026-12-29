// Making a send: what, for whom, and until when.
import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import { sizeText } from "../../shared/content.ts";
import type { Content } from "../../shared/crypto.ts";
import { allowed, EXPIRY, isEmail, type Kind, type Mode, MOST_ENV, MOST_FILE, MOST_LABEL, MOST_RECIPIENTS, MOST_TEXT, tidyEmail } from "../../shared/limits.ts";
import { Back, Close, Env, File as FileIcon, Key, Mark, Text } from "../parts/icons";
import { Field, LinkField, Problem, Say, useWork } from "../parts/parts";
import { create, SignedOut } from "./api";
import { EXPIRIES } from "./words";

const KINDS: [Kind, string, () => React.ReactNode][] = [["text", "Text", Text], ["login", "Login", Key], ["env", ".env", Env], ["file", "File", FileIcon]];
const NO_LOGIN = { website: "", username: "", password: "", notes: "" };
const OPENS: Record<Mode, [string, string][]> = {
  private: [["1", "Once each"], ["2", "2 times each"], ["3", "3 times each"], ["5", "5 times each"], ["10", "10 times each"]],
  open: [["", "No limit"], ["1", "Once"], ["5", "5 times"], ["10", "10 times"], ["100", "100 times"]],
};

export function Compose({ first, onBack, onSent, onDetails, onSignedOut }: { first: boolean; onBack: () => void; onSent: () => void; onDetails: (id: string) => void; onSignedOut: () => void }) {
  const [kind, setKind] = useState<Kind>("text");
  const [text, setText] = useState("");
  const [login, setLogin] = useState(NO_LOGIN);
  const [env, setEnv] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<Mode>("private");
  const [people, setPeople] = useState<string[]>([]);
  const [typed, setTyped] = useState("");
  const [seconds, setSeconds] = useState(EXPIRY.private);
  const [opens, setOpens] = useState("1");
  const [label, setLabel] = useState("");
  const [part, setPart] = useState<number | null>(null);
  const [made, setMade] = useState<{ id: string; address: string; mode: Mode } | null>(null);
  const { busy, problem, setProblem, submit } = useWork();

  const choose = (next: Mode) => { setMode(next); setSeconds(EXPIRY[next]); setOpens(next === "open" ? "" : "1"); setProblem(""); };
  const pick = (next: Kind) => { setKind(next); setProblem(""); if (!allowed(next, mode)) choose("private"); };
  const words = { text: "Text", login: "Login", env: ".env file", file: "File" }[kind];

  async function content(): Promise<Content> {
    if (kind === "text") {
      if (!text.trim()) throw new Say("Write something to send first.");
      if (text.length > MOST_TEXT) throw new Say(`Text can have ${MOST_TEXT.toLocaleString("en")} characters. Send this as a file instead.`);
      return { kind, text };
    }
    if (kind === "login") {
      if (!login.password) throw new Say("Add the password first.");
      if (Object.values(login).join("").length > MOST_TEXT) throw new Say("That's too long for a login.");
      return { kind, login };
    }
    if (kind === "env") {
      if (!env.trim()) throw new Say("Paste the .env file first, or choose it.");
      if (new TextEncoder().encode(env).length > MOST_ENV) throw new Say("An .env file can be 256 KB. Send this as a file instead.");
      return { kind, text: env };
    }
    if (!file) throw new Say("Choose a file first.");
    if (file.size > MOST_FILE) throw new Say(`Files can be ${sizeText(MOST_FILE)}. This one is ${sizeText(file.size)}.`);
    const bytes = await file.arrayBuffer().catch(() => { throw new Say("That file can't be read any more. Choose it again."); });
    return { kind, bytes: new Uint8Array(bytes), name: file.name.slice(0, 255), type: file.type };
  }

  const start = submit(async () => {
    const what = await content();
    const all = mode === "private" ? withTyped(people, typed) : [];
    if (mode === "private" && !all.length) throw new Say("Add the email of at least one person.");
    if (all.length > MOST_RECIPIENTS) throw new Say(`You can send to ${MOST_RECIPIENTS} people at once.`);
    setPeople(all);
    setTyped("");
    setPart(0);
    try {
      const { id, address } = await create(what, { label: label.trim() || words, mode, recipients: all, seconds, maxOpens: opens ? Number(opens) : null }, setPart);
      setMade({ id, address, mode });
      scrollTo(0, 0);
      // Nothing secret stays behind in the form.
      setText(""); setLogin(NO_LOGIN); setEnv(""); setFile(null); setLabel(""); setPeople([]);
      onSent();
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut();
      throw e;
    } finally {
      setPart(null);
    }
  });

  if (made) return <Ready {...made} onDetails={() => onDetails(made.id)} onAgain={() => { setMade(null); setKind("text"); choose("private"); }} />;
  return (
    <div className="page">
      <div className="title">{!first && <button className="icon back" aria-label="Back to your sends" onClick={onBack}><Back /></button>}<h1>What do you want to send?</h1></div>
      <form onSubmit={start} noValidate>
        <fieldset disabled={busy}>
          <div className="kinds" role="group" aria-label="Kind">
            {KINDS.map(([id, name, Icon]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => pick(id)}><Icon />{name}</button>)}
          </div>

          {kind === "text" && <Field label="Text">{(id) => <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="A password, a note, anything" autoComplete="off" />}</Field>}
          {kind === "login" && (
            <div className="group">
              <Field label="Website">{(id) => <input id={id} value={login.website} onChange={(e) => setLogin({ ...login, website: e.target.value })} inputMode="url" autoCapitalize="none" autoComplete="off" placeholder="https://" />}</Field>
              <Field label="Username">{(id) => <input id={id} value={login.username} onChange={(e) => setLogin({ ...login, username: e.target.value })} autoCapitalize="none" autoComplete="off" spellCheck={false} />}</Field>
              <Field label="Password">{(id) => <input id={id} className="secret" value={login.password} onChange={(e) => setLogin({ ...login, password: e.target.value })} autoCapitalize="none" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" />}</Field>
              <Field label="Note (optional)">{(id) => <input id={id} value={login.notes} onChange={(e) => setLogin({ ...login, notes: e.target.value })} autoComplete="off" />}</Field>
            </div>
          )}
          {kind === "env" && <EnvInput value={env} onChange={setEnv} onProblem={setProblem} />}
          {kind === "file" && <FileInput file={file} onChange={(f) => { setFile(f); setProblem(""); }} />}

          <fieldset className="who">
            <legend>Who can open it?</legend>
            <label><input type="radio" name="mode" checked={mode === "private"} onChange={() => choose("private")} /><span><b>Only people I choose</b><small>They confirm their email with a code</small></span></label>
            <label><input type="radio" name="mode" checked={mode === "open"} disabled={!allowed(kind, "open")} onChange={() => choose("open")} /><span><b>Anyone with the link</b><small>{allowed(kind, "open") ? "No email needed" : "Not for logins and .env files"}</small></span></label>
          </fieldset>
          {mode === "private" ? <People people={people} typed={typed} onPeople={setPeople} onTyped={setTyped} onProblem={setProblem} />
            : <p className="warning">Whoever gets this link can open it, even if it was forwarded. Don't use it for passwords.</p>}

          <div className="pair">
            <Field label="Stops working after">{(id) => <select id={id} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))}>{EXPIRIES.map(([n, name]) => <option key={n} value={n}>{name}</option>)}</select>}</Field>
            <Field label="Can be opened">{(id) => <select id={id} value={opens} onChange={(e) => setOpens(e.target.value)}>{OPENS[mode].map(([n, name]) => <option key={n} value={n}>{name}</option>)}</select>}</Field>
          </div>
          <Field label="Name (optional)" note="To find it in your list. Envi can read this name, so keep secrets out of it.">{(id) => <input id={id} value={label} maxLength={MOST_LABEL} onChange={(e) => setLabel(e.target.value)} placeholder={words} autoComplete="off" />}</Field>
        </fieldset>

        <Problem>{problem}</Problem>
        {part === null ? <button className="button big accent">Lock it and make a link</button>
          : <div className="sending" role="status"><Mark size={26} busy /><span>{part === 0 ? "Locking it in your browser" : part < 1 ? `Uploading, ${Math.round(part * 100)}%` : "Almost done"}</span><progress max={1} value={part} aria-label="Upload" /></div>}
      </form>
    </div>
  );
}

function Ready({ address, mode, onDetails, onAgain }: { address: string; mode: Mode; onDetails: () => void; onAgain: () => void }) {
  return (
    <div className="page ready">
      <div className="ready-mark"><Mark size={92} /></div>
      <h1>Your link is ready</h1>
      <LinkField address={address} />
      {mode === "private" ? <p className="note">Don't email this link to the same address that gets the code. Send it another way, such as a chat.</p>
        : <p className="note">Anyone who has this link can open it.</p>}
      <div className="buttons"><button className="button big" onClick={onAgain}>Send something else</button><button className="button big" onClick={onDetails}>See details</button></div>
    </div>
  );
}

const withTyped = (people: string[], typed: string) => {
  const added = typed.split(/[\s,;]+/).map(tidyEmail).filter(Boolean);
  const bad = added.find((e) => !isEmail(e));
  if (bad) throw new Say(`"${bad}" isn't an email address.`);
  return [...new Set([...people, ...added])];
};

function People({ people, typed, onPeople, onTyped, onProblem }: { people: string[]; typed: string; onPeople: (p: string[]) => void; onTyped: (t: string) => void; onProblem: (p: string) => void }) {
  const add = (value = typed) => {
    try {
      onPeople(withTyped(people, value));
      onTyped("");
      onProblem("");
    } catch (e) {
      onTyped(value);
      onProblem((e as Error).message);
    }
  };
  const press = (e: KeyboardEvent) => {
    if ([",", ";", " "].includes(e.key) || (e.key === "Enter" && typed.trim())) { e.preventDefault(); if (typed.trim()) add(); }
    if (e.key === "Backspace" && !typed) onPeople(people.slice(0, -1));
  };
  return (
    <Field label="Their email">
      {(id) => (
        <div className="people">
          {people.map((email) => <span key={email} className="person">{email}<button type="button" aria-label={`Remove ${email}`} onClick={() => onPeople(people.filter((p) => p !== email))}><Close /></button></span>)}
          <input id={id} type="email" value={typed} onChange={(e) => onTyped(e.target.value)} onKeyDown={press}
            onPaste={(e) => { const all = e.clipboardData.getData("text"); if (/[\s,;]/.test(all.trim())) { e.preventDefault(); add(`${typed} ${all}`); } }}
            placeholder={people.length ? "Add another" : "name@company.com"} autoCapitalize="none" autoComplete="off" spellCheck={false} enterKeyHint="done" />
        </div>
      )}
    </Field>
  );
}

/** Dropping a file next to the box would make the browser leave the page, and lose the form. */
function useDrop(onFile: (f: File) => void) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    const stop = (e: globalThis.DragEvent) => e.preventDefault();
    addEventListener("dragover", stop);
    addEventListener("drop", stop);
    return () => { removeEventListener("dragover", stop); removeEventListener("drop", stop); };
  }, []);
  return {
    "data-over": over || undefined,
    onDragEnter: () => setOver(true),
    onDragLeave: (e: DragEvent) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f) onFile(f); },
  };
}

function EnvInput({ value, onChange, onProblem }: { value: string; onChange: (v: string) => void; onProblem: (p: string) => void }) {
  const chosen = useRef<HTMLInputElement>(null);
  const read = async (f: File) => {
    if (f.size > MOST_ENV) return onProblem("An .env file can be 256 KB. Send this as a file instead.");
    onProblem("");
    onChange(await f.text());
  };
  return (
    <div className="field" {...useDrop((f) => void read(f))}>
      <div className="field-top"><label htmlFor="env">.env file</label><button type="button" className="link" onClick={() => chosen.current?.click()}>Choose a file</button></div>
      <textarea id="env" className="code" value={value} onChange={(e) => onChange(e.target.value)} placeholder={"DATABASE_URL=\nAPI_KEY="} autoCapitalize="none" autoComplete="off" spellCheck={false} />
      <input ref={chosen} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
    </div>
  );
}

function FileInput({ file, onChange }: { file: File | null; onChange: (f: File | null) => void }) {
  return (
    <label className="drop" {...useDrop(onChange)}>
      <input type="file" aria-label="File" onChange={(e) => { const f = e.target.files?.[0]; if (f) onChange(f); e.target.value = ""; }} />
      <FileIcon />
      <b>{file ? file.name : "Choose a file or drop it here"}</b>
      <span>{file ? `${sizeText(file.size)}. Click to choose another` : `Up to ${sizeText(MOST_FILE)}`}</span>
    </label>
  );
}
