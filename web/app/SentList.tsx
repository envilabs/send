// Everything someone has sent: a table on a wide screen, a list on a phone.
import { type KeyboardEvent, useMemo, useState } from "react";
import type { Kind } from "../../shared/limits.ts";
import { Copy, Done, Env, File, Key, Plus, Search, Text } from "../parts/icons";
import { exact, Problem, useCopy } from "../parts/parts";
import { addressOf, type Send } from "./api";
import { kept } from "./keep";
import { KIND, STATUS, when } from "./words";

const ICON: Record<Kind, () => React.ReactNode> = { text: Text, login: Key, env: Env, file: File };
const FILTERS = [["all", "All"], ["running", "Working"], ["over", "Ended"]] as const;
const people = (s: Send) => (s.mode === "open" ? "Anyone with the link" : s.emails.length > 1 ? `${s.emails[0]} and ${s.emails.length - 1} more` : s.emails[0]);

type Props = { sends: Send[] | null; links: Map<string, string>; chosen: string | null; more: boolean; problem: string; onOpen: (id: string) => void; onNew: () => void; onOlder: () => void; onRetry: () => void };

export function SentList({ sends, links, chosen, more, problem, onOpen, onNew, onOlder, onRetry }: Props) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return (sends ?? []).filter((s) => (filter === "all" || (filter === "running") === s.running) && words.every((w) => `${s.label} ${s.emails.join(" ")} ${KIND[s.kind]}`.toLowerCase().includes(w)));
  }, [sends, query, filter]);
  // The arrows go from one send to the next, as in a mail app.
  const move = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>(".row")];
    const next = rows[rows.indexOf(document.activeElement as HTMLElement) + (e.key === "ArrowDown" ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  };

  return (
    <section className="side" aria-label="Your sends" data-narrow={chosen ? "" : undefined}>
      <div className="tools">
        <label className="search"><Search /><input type="search" aria-label="Search" placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} /></label>
        <div className="filters" role="group" aria-label="Show">{FILTERS.map(([id, name]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</button>)}</div>
        <button className="button big accent new" onClick={onNew}><span><Plus />New send</span></button>
      </div>
      {problem && <div className="side-problem"><Problem>{problem}</Problem><button className="button" onClick={onRetry}>Try again</button></div>}
      {sends === null && !problem && <ul className="list" aria-busy="true">{[1, 2, 3].map((n) => <li key={n} className="ghost" />)}</ul>}
      {found.length > 0 && <div className="heads" aria-hidden="true"><span>Name</span><span>For</span><span>Status</span><span>Opened</span><span>Ends</span><span /></div>}
      <ul className="list" onKeyDown={move}>
        {found.map((s) => {
          const Icon = ICON[s.kind];
          return (
            <li key={s.id} data-chosen={s.id === chosen || undefined} data-over={!s.running || undefined}>
              <button className="row" aria-current={s.id === chosen} onClick={() => onOpen(s.id)}>
                <span className="cell-name"><Icon /><b>{s.label}</b></span>
                <span className="cell-for">{people(s)}</span>
                <span className="status" data-is={s.status}>{STATUS[s.status]}</span>
                <span className="cell-opens">{s.opens}{s.maxOpens ? ` of ${s.maxOpens * Math.max(1, s.emails.length)}` : ""}</span>
                <span className="cell-when" title={exact(s.running ? s.expiresAt : s.createdAt)}>{when(s)}</span>
              </button>
              {s.running && links.get(s.id) === s.linkId && <CopyLink id={s.id} name={s.label} />}
            </li>
          );
        })}
      </ul>
      {sends && !found.length && <p className="none">Nothing found</p>}
      {more && !query && <button className="button older" onClick={onOlder}>Show older ones</button>}
    </section>
  );
}

function CopyLink({ id, name }: { id: string; name: string }) {
  const [done, copy] = useCopy();
  return (
    <button className="icon copy-link" data-done={done || undefined} aria-label={done ? "Copied" : `Copy the link of ${name}`} title="Copy link"
      onClick={async () => { const have = await kept(id); if (have) copy(await addressOf(have)); }}>{done ? <Done /> : <Copy />}</button>
  );
}
