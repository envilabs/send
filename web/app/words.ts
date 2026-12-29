// How things are called on the screen.
import { DAY, HOUR, type Kind } from "../../shared/limits.ts";
import { ago } from "../parts/parts";
import type { Send, Status } from "./api";

export const STATUS: Record<Status, string> = { waiting: "Not opened", opened: "Opened", locked: "Locked", expired: "Expired", cancelled: "Cancelled", turned_off: "Turned off" };
export const KIND: Record<Kind, string> = { text: "Text", login: "Login", env: ".env", file: "File" };
export const EVENT: Record<string, string> = {
  created: "You made this", code_requested: "A code was emailed", code_failed: "A wrong code was typed", locked: "Locked after 10 wrong codes", unlocked: "You unlocked it",
  opened: "Opened", link_replaced: "You replaced the link", expiry_changed: "You changed when it ends", cancelled: "You cancelled it",
};
export const EXPIRIES: [number, string][] = [[HOUR, "1 hour"], [6 * HOUR, "6 hours"], [DAY, "24 hours"], [3 * DAY, "3 days"], [7 * DAY, "7 days"], [14 * DAY, "14 days"], [30 * DAY, "30 days"]];
export const when = (s: Send) => (s.running ? `ends ${ago(s.expiresAt)}` : ago(s.createdAt));
