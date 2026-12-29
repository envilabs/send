// The emails Send writes. None of them has a link to a send in it, because the link opens it.
export type MailEnv = { MAIL_FROM: string; RESEND_API_KEY?: string; SHARE_ORIGIN: string; SEND_ORIGIN: string; REPORTS_TO?: string };
type Message = { to: string; subject: string; heading: string; lines: string[]; code?: string; link?: { href: string; label: string } };

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function html(m: Message) {
  const lines = m.lines.map((l) => `<p style="margin:0 0 16px">${escape(l)}</p>`).join("");
  const code = m.code ? `<p style="margin:0 0 20px;padding:20px 0;background:#f5f5f5;text-align:center;font-size:32px;font-weight:700;letter-spacing:8px;color:#000">${m.code}</p>` : "";
  const link = m.link ? `<p style="margin:0 0 20px"><a href="${escape(m.link.href)}" style="display:inline-block;padding:12px 20px;background:#ff9b3d;color:#000;font-weight:600;text-decoration:none">${escape(m.link.label)}</a></p>` : "";
  return `<!doctype html><html lang="en"><body style="margin:0;padding:40px 16px;background:#fafafa;font-family:Inter,-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.6;color:#404040"><div style="max-width:480px;margin:0 auto;padding:32px;background:#fff;border:1px solid #e8e8e8"><h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#000">${escape(m.heading)}</h1>${code}${lines}${link}</div></body></html>`;
}
const plain = (m: Message) => [m.heading, m.code, ...m.lines, m.link && `${m.link.label}: ${m.link.href}`].filter(Boolean).join("\n\n");
/** A subject is one line, whatever someone called their send. */
const oneLine = (s: string) => s.replace(/[\r\n\t]+/g, " ").slice(0, 150);

/** Never throws, and never logs the address or the text. */
export async function send(env: MailEnv, m: Message): Promise<void> {
  if (!env.RESEND_API_KEY) {
    // On a developer's own machine the email is printed instead.
    if (new URL(env.SHARE_ORIGIN).hostname.endsWith("localhost")) return console.log(`email to ${m.to}\n${plain(m)}\n`);
    return console.error("RESEND_API_KEY is not set");
  }
  const body = JSON.stringify({ from: env.MAIL_FROM, to: [m.to], subject: oneLine(m.subject), text: plain(m), html: html(m) });
  for (let attempt = 0; attempt < 2; attempt++) {
    const reply = await fetch("https://api.resend.com/emails", {
      method: "POST", headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(8_000),
    }).catch(() => null);
    if (reply?.ok) return;
    console.error(`Resend answered ${reply ? reply.status : "nothing"}`);
    if (reply && reply.status < 500 && reply.status !== 429) return;
  }
}

export const codeEmail = (to: string, code: string, sender: string): Message => ({
  to, code, subject: "Your Envi Send code", heading: "Your code",
  lines: [`Type it on the page where you opened the link from ${sender}. It works for 10 minutes.`, "If you didn't ask for this, ignore it. Never share the code."],
});

const details = (env: MailEnv, id: string) => ({ href: `${env.SEND_ORIGIN}/sends/${id}`, label: "See details" });

export const openedEmail = (env: MailEnv, to: string, id: string, label: string, who: string | null): Message => ({
  to, subject: `Opened: ${label}`, heading: `"${label}" was opened`, link: details(env, id),
  lines: [who ? `${who} opened it just now.` : "Someone with the link opened it just now. We only email you the first time."],
});

export const lockedEmail = (env: MailEnv, to: string, id: string, label: string, who: string): Message => ({
  to, subject: `Locked: ${label}`, heading: "Too many wrong codes", link: details(env, id),
  lines: [`Someone typed 10 wrong codes for ${who} on "${label}", so ${who} can't open it for now.`, `If it was really them, unlock it. If not, replace the link or cancel.`],
});

export const reportEmail = (to: string, linkId: string, reason: string): Message => ({
  to, subject: "Envi Send: a link was reported", heading: "A link was reported", lines: [`Link: ${linkId}`, reason || "No reason given."],
});
