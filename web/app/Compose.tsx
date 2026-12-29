// Making a send: what, for whom, and until when.
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { readEnv, sizeText } from "../../shared/content.ts";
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
  const [made, setMade] = useState<(Made & { id: string }) | null>(null);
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
    const named = label.trim() || words;
    setPart(0);
    try {
      const { id, address } = await create(what, { label: named, mode, recipients: all, seconds, maxOpens: opens ? Number(opens) : null }, setPart);
      setMade({ id, address, mode, label: named, people: all, seconds, opens });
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

  const take = async (f: File) => {
    if (busy) return;
    setMade(null);
    setProblem("");
    if (!/(^|\.)env(\.|$)/i.test(f.name) || f.size > MOST_ENV) { setKind("file"); setFile(f); return; }
    pick("env");
    setEnv(await f.text());
  };
  const over = useFiles((f) => void take(f));

  if (made) return <Ready {...made} onDetails={() => onDetails(made.id)} onAgain={() => { setMade(null); setKind("text"); choose("private"); }} />;
  const secret = (name: keyof typeof login, title: string, more = {}) =>
    <Field label={title}>{(id) => <input id={id} value={login[name]} onChange={(e) => setLogin({ ...login, [name]: e.target.value })} autoCapitalize="none" autoComplete="off" spellCheck={false} {...more} />}</Field>;
  return (
    <form className="page compose" onSubmit={start} noValidate onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); e.currentTarget.requestSubmit(); } }}>
      <fieldset className="what" disabled={busy}>
        <div className="title">{!first && <button type="button" className="icon back" aria-label="Back to your sends" onClick={onBack}><Back /></button>}<h1>What do you want to send?</h1></div>
        <div className="kinds" role="group" aria-label="Kind">
          {KINDS.map(([id, name, Icon]) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => pick(id)}><Icon />{name}</button>)}
        </div>
        {kind === "text" && <Field label="Text">{(id) => <textarea id={id} value={text} onChange={(e) => setText(e.target.value)} placeholder="A password, a note, anything" autoComplete="off" />}</Field>}
        {kind === "login" && (
          <div className="group">
            {secret("website", "Website", { inputMode: "url", placeholder: "https://" })}
            {secret("username", "Username")}
            {secret("password", "Password", { className: "secret", "data-1p-ignore": true, "data-lpignore": "true" })}
            <Field label="Note (optional)">{(id) => <textarea id={id} value={login.notes} onChange={(e) => setLogin({ ...login, notes: e.target.value })} autoComplete="off" />}</Field>
          </div>
        )}
        {kind === "env" && <EnvInput value={env} onChange={setEnv} onProblem={setProblem} />}
        {kind === "file" && <FileInput file={file} onChange={(f) => { setFile(f); setProblem(""); }} />}
      </fieldset>

      <div className="how">
        <fieldset disabled={busy}>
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
        <div className="finish">
          <Problem>{problem}</Problem>
          {part === null ? <button className="button big accent">Lock it and make a link</button>
            : <div className="sending" role="status"><Mark size={26} busy /><span>{part === 0 ? "Locking it in your browser" : part < 1 ? `Uploading, ${Math.round(part * 100)}%` : "Almost done"}</span><progress max={1} value={part} aria-label="Upload" /></div>}
          <p className="keys"><kbd>{MAC ? "⌘" : "Ctrl"}</kbd><kbd>Enter</kbd></p>
        </div>
      </div>
      {over && <div className="drop-here" aria-hidden="true"><Mark size={84} busy /><b>Drop it to send it</b></div>}
    </form>
  );
}
const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

type Made = { address: string; mode: Mode; label: string; people: string[]; seconds: number; opens: string };
function Ready({ address, mode, label, people, seconds, opens, onDetails, onAgain }: Made & { onDetails: () => void; onAgain: () => void }) {
  return (
    <div className="page compose ready">
      <div className="what">
        <div className="ready-mark"><Mark size={92} /></div>
        <h1>Your link is ready</h1>
        <LinkField address={address} />
        {mode === "private" ? <p className="note">Don't email this link to the same address that gets the code. Send it another way, such as a chat.</p>
          : <p className="note">Anyone who has this link can open it.</p>}
      </div>
      <div className="how">
        <dl className="summary">
          <div><dt>Name</dt><dd>{label}</dd></div>
          <div><dt>For</dt><dd>{mode === "open" ? "Anyone with the link" : people.map((p) => <span key={p}>{p}</span>)}</dd></div>
          <div><dt>Can be opened</dt><dd>{OPENS[mode].find(([n]) => n === opens)?.[1]}</dd></div>
          <div><dt>Stops working after</dt><dd>{EXPIRIES.find(([n]) => n === seconds)?.[1]}</dd></div>
        </dl>
        <div className="buttons"><button className="button big" onClick={onAgain}>Send something else</button><button className="button big" onClick={onDetails}>See details</button></div>
      </div>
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

/** Takes a file that is dropped or pasted anywhere on the page. Says whether one is being dragged over it. */
function useFiles(onFile: (f: File) => void) {
  const [over, setOver] = useState(false);
  const latest = useRef(onFile);
  latest.current = onFile;
  useEffect(() => {
    const has = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
    const drag = (e: DragEvent) => { if (has(e)) { e.preventDefault(); setOver(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const drop = (e: DragEvent) => {
      if (!has(e)) return;
      e.preventDefault();
      setOver(false);
      const f = e.dataTransfer!.files[0];
      if (f) latest.current(f);
    };
    const paste = (e: ClipboardEvent) => { const f = e.clipboardData?.files[0]; if (f) { e.preventDefault(); latest.current(f); } };
    addEventListener("dragover", drag);
    addEventListener("dragleave", leave);
    addEventListener("drop", drop);
    addEventListener("paste", paste);
    return () => { removeEventListener("dragover", drag); removeEventListener("dragleave", leave); removeEventListener("drop", drop); removeEventListener("paste", paste); };
  }, []);
  return over;
}

function EnvInput({ value, onChange, onProblem }: { value: string; onChange: (v: string) => void; onProblem: (p: string) => void }) {
  const chosen = useRef<HTMLInputElement>(null);
  const count = useMemo(() => readEnv(value).length, [value]);
  const read = async (f: File) => {
    if (f.size > MOST_ENV) return onProblem("An .env file can be 256 KB. Send this as a file instead.");
    onProblem("");
    onChange(await f.text());
  };
  return (
    <div className="field">
      <div className="field-top"><label htmlFor="env">.env file</label>{count > 0 && <span className="note">{count === 1 ? "1 value" : `${count} values`}</span>}<button type="button" className="link" onClick={() => chosen.current?.click()}>Choose a file</button></div>
      <textarea id="env" className="code" value={value} onChange={(e) => onChange(e.target.value)} placeholder={"DATABASE_URL=\nAPI_KEY="} autoCapitalize="none" autoComplete="off" spellCheck={false} />
      <input ref={chosen} type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void read(f); }} />
    </div>
  );
}

function FileInput({ file, onChange }: { file: File | null; onChange: (f: File | null) => void }) {
  return (
    <label className="drop">
      <input type="file" aria-label="File" onChange={(e) => { const f = e.target.files?.[0]; if (f) onChange(f); e.target.value = ""; }} />
      <FileIcon />
      <b>{file ? file.name : "Choose a file or drop it here"}</b>
      <span>{file ? `${sizeText(file.size)}. Click to choose another` : `Up to ${sizeText(MOST_FILE)}`}</span>
    </label>
  );
}
