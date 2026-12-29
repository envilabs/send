// One send: who has opened it, what happened, and how to end it.
import { useCallback, useEffect, useState } from "react";
import { Back } from "../parts/icons";
import { ago, exact, LinkField, Problem, says, Sure, useWork } from "../parts/parts";
import { addressOf, cancel, type Details, details, extend, remove, replaceLink, SignedOut, unlock } from "./api";
import { type Kept, kept } from "./keep";
import { EVENT, EXPIRIES, KIND, STATUS } from "./words";

export function DetailsPage({ id, onBack, onChanged, onGone, onSignedOut }: { id: string; onBack: () => void; onChanged: () => void; onGone: () => void; onSignedOut: () => void }) {
  const [send, setSend] = useState<Details | null>(null);
  const [link, setLink] = useState<{ have: Kept; address: string } | null>(null);
  const [failed, setFailed] = useState("");
  const { busy, problem, run } = useWork();

  const load = useCallback(async () => {
    try {
      const [found, have] = await Promise.all([details(id), kept(id)]);
      setSend(found);
      // Another browser may have replaced it since.
      setLink(have && have.linkId === found.linkId ? { have, address: await addressOf(have) } : null);
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut();
      else setFailed(says(e));
    }
  }, [id, onSignedOut]);
  useEffect(() => void load(), [load]);
  const act = (work: () => Promise<unknown>) => run(async () => {
    try {
      await work();
    } catch (e) {
      if (e instanceof SignedOut) onSignedOut();
      throw e;
    }
    await load();
    onChanged();
  });

  const title = (text: string) => <div className="title"><button className="icon back" aria-label="Back to your sends" onClick={onBack}><Back /></button><h1>{text}</h1></div>;
  if (failed) return <div className="page">{title("Can't show this")}<Problem>{failed}</Problem></div>;
  if (!send) return <div className="page" aria-busy="true"><div className="title"><span className="ghost line" /></div><div className="ghost block" /></div>;
  return (
    <div className="page">
      {title(send.label)}
      <dl className="facts">
        <div><dt>Status</dt><dd><span className="status" data-is={send.status}>{STATUS[send.status]}</span></dd></div>
        <div><dt>{send.running ? "Ends" : "Ended"}</dt><dd title={exact(send.expiresAt)}>{send.running || send.status === "expired" ? ago(send.expiresAt) : "early"}</dd></div>
        <div><dt>Opened</dt><dd>{send.opens}{send.maxOpens ? ` of ${send.maxOpens * Math.max(1, send.recipients.length)}` : send.opens === 1 ? " time" : " times"}</dd></div>
        <div><dt>Kind</dt><dd>{KIND[send.kind]}</dd></div>
      </dl>

      {send.running && (
        <section>
          <h2>Link</h2>
          {link ? <LinkField address={link.address} /> : <p className="note">Only the browser that made this has the link. Open that one to copy it, or make a new send.</p>}
          {link && <Sure label="Replace link" question="The link you have now stops working at once. Everyone needs the new one." yes="Replace link" disabled={busy || !send.canReplace} onYes={() => act(() => replaceLink(id, link.have))} />}
          {!send.canReplace && <p className="note">Everyone has opened it already, so a new link would show nothing. Make a new send instead.</p>}
        </section>
      )}

      {send.recipients.length > 0 && (
        <section>
          <h2>Recipients</h2>
          <ul className="lines">
            {send.recipients.map((r) => (
              <li key={r.id}><span>{r.email}</span>
                {r.locked ? <><span className="status" data-is="locked">Locked</span><button className="button" disabled={busy} onClick={() => act(() => unlock(id, r.id))}>Unlock</button></>
                  : <span className="note">{r.opens ? (r.opens === 1 ? "Opened" : `Opened ${r.opens} times`) : "Not opened"}</span>}
              </li>
            ))}
          </ul>
          {send.status === "locked" && <p className="note">Someone typed 10 wrong codes. Check that it was really them before you unlock it.</p>}
        </section>
      )}

      <section>
        <h2>What happened</h2>
        <ol className="lines events">{send.events.map((e) => <li key={e.id} data-is={e.type}><span>{EVENT[e.type] ?? e.type}{e.email && <small>{e.email}</small>}</span><time dateTime={e.at} title={exact(e.at)}>{ago(e.at)}</time></li>)}</ol>
      </section>

      <section className="ends">
        <Problem>{problem}</Problem>
        {send.running && (
          <label className="extend"><span>End it</span>
            <select value="" aria-label="End it" disabled={busy} onChange={(e) => { const n = Number(e.target.value); void act(() => extend(id, n)); }}>
              <option value="" disabled>Choose a new time</option>{EXPIRIES.map(([n, name]) => <option key={n} value={n}>{name} from now</option>)}
            </select>
          </label>
        )}
        <div className="buttons">
          {send.running && <Sure label="Cancel it" question="The link stops working now. This can't take back what someone has already seen." yes="Cancel it" danger disabled={busy} onYes={() => act(() => cancel(id))} />}
          <Sure label="Delete" question="This deletes the content and everything on this page. It can't be undone." yes="Delete" danger disabled={busy} onYes={() => run(async () => { await remove(id); onGone(); })} />
        </div>
      </section>
    </div>
  );
}
