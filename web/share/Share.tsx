// What someone sees who got a link: their email, a code, Reveal, and then what was sent.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { readEnv, safeName, sizeText, webAddress } from "../../shared/content.ts";
import type { Content } from "../../shared/crypto.ts";
import { isEmail, tidyEmail } from "../../shared/limits.ts";
import { Download, File, Logo, Mark } from "../parts/icons";
import { CopyButton, CopyIcon, Covered, Field, Problem, save, useWork } from "../parts/parts";
import { vaultItem } from "../../shared/handover.ts";
import { askCode, checkCode, Damaged, handOver, look, NotVerified, Over, report, reveal, secret, wasVerified } from "./api";

type Step =
  | { at: "looking" } | { at: "incomplete" } | { at: "over" } | { at: "damaged" } | { at: "offline" }
  | { at: "email" } | { at: "code"; email: string; challenge: string } | { at: "reveal"; verified: boolean } | { at: "open"; content: Content };

export function Share() {
  const [step, setStep] = useState<Step>({ at: "looking" });
  const [round, setRound] = useState(0);
  const { busy, problem, setProblem, run } = useWork();
  const [part, setPart] = useState(0);

  useEffect(() => {
    if (!secret) return setStep({ at: "incomplete" });
    setStep({ at: "looking" });
    look().then((mode) => setStep(mode === "open" ? { at: "reveal", verified: false } : wasVerified() ? { at: "reveal", verified: true } : { at: "email" }),
      (e) => setStep({ at: e instanceof Over ? "over" : "offline" }));
  }, [round]);

  const go = (next: Step) => { setProblem(""); setStep(next); };
  /** Some problems end the visit, whatever it was that asked. */
  const attempt = (work: () => Promise<unknown>) => run(async () => {
    try {
      await work();
    } catch (e) {
      if (e instanceof Over) go({ at: "over" });
      else if (e instanceof Damaged) go({ at: "damaged" });
      else if (e instanceof NotVerified) go({ at: "email" });
      else throw e;
    }
  });
  const open = () => attempt(async () => { setPart(0); go({ at: "open", content: await reveal(setPart) }); });

  return (
    <div className="share">
      <header><Logo /></header>
      <main key={step.at}>
        {step.at === "looking" && <div className="waiting" aria-busy="true"><Mark size={56} busy /><span className="hidden">Loading</span></div>}
        {step.at === "incomplete" && <Told title="This link is incomplete">The end of it is missing. Ask the sender to copy it again, and open the whole link.</Told>}
        {step.at === "over" && <Told title="This link isn't available">It may have expired, or the sender may have cancelled or replaced it. Ask them for a new one.</Told>}
        {step.at === "damaged" && <Told title="This can't be opened">It was changed on the way, or the link has a mistake in it. Ask the sender to send it again.</Told>}
        {step.at === "offline" && <Told title="Can't reach Envi" action={<button className="button big dark" onClick={() => setRound(round + 1)}>Try again</button>}>Check your connection.</Told>}
        {step.at === "email" && <Email busy={busy} problem={problem} onEmail={(email) => attempt(async () => go({ at: "code", email, challenge: await askCode(email) }))} onProblem={setProblem} />}
        {step.at === "code" && (
          <Code key={step.challenge} email={step.email} busy={busy} problem={problem} onBack={() => go({ at: "email" })}
            onCode={(code) => attempt(async () => { await checkCode(step.challenge, code); go({ at: "reveal", verified: true }); })}
            onAgain={() => attempt(async () => go({ at: "code", email: step.email, challenge: await askCode(step.email) }))} />
        )}
        {step.at === "reveal" && (
          <Step title={busy ? "Opening it" : "It's ready for you"} busy={busy} about={<>It opens here, in your browser. {step.verified ? "The sender will see that you opened it, and you may only be able to do this once." : "The sender will see that it was opened."}</>}>
            <Problem>{problem}</Problem>
            <button className="button big accent" disabled={busy} onClick={open}>{busy ? (part > 0 && part < 1 ? `Downloading, ${Math.round(part * 100)}%` : "Opening") : "Reveal"}</button>
          </Step>
        )}
        {step.at === "open" && <Opened content={step.content} />}
      </main>
      <footer>
        <p>Locked in the sender's browser. Envi can't read it.</p>
        {!["looking", "incomplete", "over", "offline"].includes(step.at) && <Report />}
      </footer>
    </div>
  );
}

const Told = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <div className="step alone"><h1>{title}</h1><p className="note">{children}</p>{action}</div>;

/** What is going on, and what to do about it: under each other on a phone, side by side on a desk. */
const Step = ({ title, about, children, busy }: { title: string; about: ReactNode; children: ReactNode; busy?: boolean }) => (
  <div className="step"><div className="say"><div className="big-mark"><Mark size={92} busy={busy} /></div><h1>{title}</h1><p className="note">{about}</p></div><div className="do">{children}</div></div>
);

function Email({ busy, problem, onEmail, onProblem }: { busy: boolean; problem: string; onEmail: (email: string) => void; onProblem: (p: string) => void }) {
  const [email, setEmail] = useState("");
  return (
    <Step title="Someone sent you something" about="Type the email address they sent it to. You'll get a code to show that it's yours.">
      <form noValidate onSubmit={(e) => { e.preventDefault(); isEmail(tidyEmail(email)) ? onEmail(tidyEmail(email)) : onProblem("That isn't an email address."); }}>
        <Field label="Your email">{(id) => <input id={id} type="email" name="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" spellCheck={false} autoFocus />}</Field>
        <Problem>{problem}</Problem>
        <button className="button big accent" disabled={busy}>{busy ? "Asking for a code" : "Email me a code"}</button>
      </form>
    </Step>
  );
}

function Code({ email, busy, problem, onCode, onAgain, onBack }: { email: string; busy: boolean; problem: string; onCode: (code: string) => void; onAgain: () => void; onBack: () => void }) {
  const [code, setCode] = useState("");
  const [wait, setWait] = useState(60);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setInterval(() => setWait((n) => Math.max(0, n - 1)), 1000);
    return () => clearInterval(timer);
  }, []);
  // After a wrong code the field is empty again and ready.
  useEffect(() => { if (problem) { setCode(""); field.current?.focus(); } }, [problem]);
  const type = (text: string) => {
    const digits = text.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    if (digits.length === 6 && digits !== code) onCode(digits);
  };
  return (
    <Step title="Check your email" about={<>If this was sent to <b>{email}</b>, a code is on its way there. It works for 10 minutes.</>}>
      <form onSubmit={(e) => { e.preventDefault(); if (code.length === 6) onCode(code); }}>
        <Field label="Code">{(id) => <input ref={field} id={id} className="digits" value={code} onChange={(e) => type(e.target.value)} readOnly={busy} inputMode="numeric" autoComplete="one-time-code" placeholder="000000" autoFocus />}</Field>
        <Problem>{problem}</Problem>
        <button className="button big accent" disabled={busy || code.length < 6}>{busy ? "Checking" : "Continue"}</button>
        <div className="buttons">
          <button type="button" className="button" disabled={busy || wait > 0} onClick={onAgain}>{wait ? `New code in ${wait}` : "Get a new code"}</button>
          <button type="button" className="button" disabled={busy} onClick={onBack}>Use another email</button>
        </div>
      </form>
    </Step>
  );
}

/** The thing itself, with everything someone can do with it in one row. */
const Thing = ({ title, actions, children }: { title: string; actions: ReactNode; children: ReactNode }) => (
  <div className="content"><h1>{title}</h1><div className="thing">{children}</div><div className="buttons">{actions}</div><p className="note">Save what you need before you close this page. The link may not open again.</p></div>
);

function Opened({ content }: { content: Content }) {
  if (content.kind === "text") return (
    <Thing title="Here it is" actions={<><CopyButton text={content.text} label="Copy" accent /><SaveToVault content={content} /></>}><pre className="shown">{content.text}</pre></Thing>
  );
  if (content.kind === "login") {
    const { website, username, password, notes } = content.login;
    const address = webAddress(website);
    return (
      <Thing title="A login for you" actions={<SaveToVault content={content} />}>
        <dl className="values shown">
          {website && <div><dt>Website</dt><dd><span className="open-value">{address ? <a href={address} target="_blank" rel="noopener noreferrer">{website}</a> : website}</span><CopyIcon text={website} name="website" /></dd></div>}
          {username && <div><dt>Username</dt><dd><span className="open-value">{username}</span><CopyIcon text={username} name="username" /></dd></div>}
          <div><dt>Password</dt><dd><Covered value={password} name="password" /></dd></div>
          {notes && <div><dt>Note</dt><dd><span className="open-value">{notes}</span><CopyIcon text={notes} name="note" /></dd></div>}
        </dl>
      </Thing>
    );
  }
  if (content.kind === "env") {
    const rows = readEnv(content.text);
    return (
      <Thing title="An .env file for you" actions={<><CopyButton text={content.text} label="Copy all" accent /><button className="button" onClick={() => save(content.text, ".env")}>Download</button><SaveToVault content={content} /></>}>
        {rows.length ? <dl className="values shown keys">{rows.map((r, i) => <div key={i}><dt>{r.key}</dt><dd><Covered value={r.value} name={r.key} /></dd></div>)}</dl> : <pre className="shown">{content.text}</pre>}
      </Thing>
    );
  }
  const name = safeName(content.name);
  return (
    <Thing title="A file for you" actions={<button className="button accent" onClick={() => save(content.bytes, name)}><span className="with-icon"><Download />Download</span></button>}>
      <div className="shown a-file"><File /><span><b>{name}</b><small>{sizeText(content.bytes.length)}</small></span></div>
      <p className="warning">Only open files from people you trust. Envi can't check what's in a locked file.</p>
    </Thing>
  );
}

const VAULT = <svg viewBox="0 0 36 36" aria-hidden="true"><path d="M5 5H22A9 9 0 0 1 31 14V31" fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" /><circle cx="5" cy="18" r="5" fill="#ff5a1f" /><circle cx="18" cy="18" r="5" fill="#ff9b3d" /><circle cx="18" cy="31" r="5" fill="#ffc07a" /></svg>;

function SaveToVault({ content }: { content: Content }) {
  const item = vaultItem(content);
  const [address, setAddress] = useState("");
  const { busy, problem, run } = useWork();
  if (!item) return null;
  const go = () => {
    // Opened during the click, because browsers block a window that comes later.
    const tab = window.open("about:blank", "_blank");
    void run(async () => {
      try {
        const next = await handOver(item);
        if (!tab) return setAddress(next);
        tab.opener = null;
        tab.location.replace(next);
      } catch (e) {
        tab?.close();
        throw e;
      }
    });
  };
  return <>
    {address ? <a className="button" href={address} target="_blank" rel="noopener noreferrer" onClick={() => setTimeout(() => setAddress(""))}><span className="with-icon">{VAULT}Open Vault to save it</span></a>
      : <button type="button" className="button" disabled={busy} onClick={go}><span className="with-icon">{VAULT}{busy ? "Opening Vault" : "Save to Vault"}</span></button>}
    <Problem>{problem}</Problem>
  </>;
}

function Report() {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [done, setDone] = useState(false);
  const { busy, problem, submit } = useWork();
  if (done) return <p role="status">Thank you. We'll look at it.</p>;
  if (!open) return <button className="link" onClick={() => setOpen(true)}>Report this link</button>;
  return (
    <form onSubmit={submit(async () => { try { await report(reason); } catch (e) { if (!(e instanceof Over)) throw e; } setDone(true); })}>
      <Field label="What's wrong with it?" note="We can turn the link off. We can't see what's inside, so tell us. Don't paste passwords here.">{(id) => <textarea id={id} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} autoFocus />}</Field>
      <Problem>{problem}</Problem>
      <div className="buttons"><button className="button dark" disabled={busy}>Send report</button><button type="button" className="button" onClick={() => setOpen(false)}>Go back</button></div>
    </form>
  );
}
