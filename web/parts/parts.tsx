// The small pieces that both pages are made of.
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Copy, Done, Eye, EyeOff } from "./icons";

/** Something a person can be told as it is. */
export class Say extends Error {}
export const says = (e: unknown) => (e instanceof Say ? e.message : "Something went wrong. Check your connection and try again.");

/** Runs one thing at a time, and keeps what went wrong. */
export function useWork() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const running = useRef(false);
  const run = async (work: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(says(e));
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  const submit = (work: () => Promise<unknown>) => (e: FormEvent) => { e.preventDefault(); void run(work); };
  return { busy, problem, setProblem, run, submit };
}

export const Problem = ({ children }: { children: ReactNode }) => <p className="problem" role="alert">{children}</p>;

export function Field({ label, note, children }: { label: string; note?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>{children(id)}{note && <small>{note}</small>}</div>;
}

export function useCopy(): [boolean, (text: string) => void] {
  const [done, setDone] = useState(false);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [done, (text) => void navigator.clipboard.writeText(text).then(() => {
    setDone(true);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), 1800);
  }, () => {})];
}

export function CopyIcon({ text, name }: { text: string; name: string }) {
  const [done, copy] = useCopy();
  return <button type="button" className="icon" data-done={done || undefined} aria-label={done ? "Copied" : `Copy ${name}`} onClick={() => copy(text)}>{done ? <Done /> : <Copy />}</button>;
}
export function CopyButton({ text, label, accent }: { text: string; label: string; accent?: boolean }) {
  const [done, copy] = useCopy();
  return <button type="button" className={accent ? "button accent" : "button"} data-done={done || undefined} onClick={() => copy(text)}>{done ? "Copied" : label}</button>;
}

export function LinkField({ address }: { address: string }) {
  const field = useRef<HTMLInputElement>(null);
  return (
    <div className="with link-field">
      <input ref={field} readOnly value={address} aria-label="Link" onFocus={() => field.current?.select()} spellCheck={false} />
      <CopyButton text={address} label="Copy" accent />
    </div>
  );
}

/** A value that stays covered until someone asks for it. */
export function Covered({ value, name }: { value: string; name: string }) {
  const [shown, setShown] = useState(false);
  return (
    <>
      <span className="covered">{shown ? value || <i>empty</i> : <span className="dots" aria-label="hidden">••••••••</span>}</span>
      <button type="button" className="icon" aria-label={shown ? `Hide ${name}` : `Show ${name}`} aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? <EyeOff /> : <Eye />}</button>
      <CopyIcon text={value} name={name} />
    </>
  );
}

/** Asks once more, in the same place. */
export function Sure({ label, question, yes, danger, disabled, onYes }: { label: string; question: string; yes: string; danger?: boolean; disabled?: boolean; onYes: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <button type="button" className={danger ? "button danger" : "button"} disabled={disabled} onClick={() => setAsking(true)}>{label}</button>;
  return (
    <div className="sure" role="group" aria-label={question}>
      <p>{question}</p>
      <div className="buttons">
        <button type="button" className={danger ? "button alarm" : "button dark"} autoFocus onClick={() => { setAsking(false); onYes(); }}>{yes}</button>
        <button type="button" className="button" onClick={() => setAsking(false)}>Go back</button>
      </div>
    </div>
  );
}

export function save(bytes: Uint8Array<ArrayBuffer> | string, name: string) {
  // Always as plain bytes, so that no browser opens it as a page.
  const address = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = Object.assign(document.createElement("a"), { href: address, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 60_000);
}

const days = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
/** "in 3 hours", "2 days ago". */
export function ago(when: string, now = Date.now()): string {
  const seconds = (Date.parse(when) - now) / 1000;
  const size = Math.abs(seconds);
  if (size < 60) return seconds < 0 ? "just now" : "in a minute";
  if (size < 3600) return days.format(Math.round(seconds / 60), "minute");
  if (size < 86_400 * 2) return days.format(Math.round(seconds / 3600), "hour");
  return days.format(Math.round(seconds / 86_400), "day");
}
export const exact = (when: string) => new Date(when).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
