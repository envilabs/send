// Runs the clean-up when something is due, and sleeps otherwise. One of these exists for all of Send. It is a Durable
// Object because those can wake themselves: a fixed schedule would also wake the database when there is nothing to do.
import { connect } from "./db.ts";
import { cleanUp, nextCleanUp } from "./sends.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export class Cleaner {
  constructor(private state: Pick<DurableObjectState, "storage">, private env: { DATABASE_URL: string; BOXES: R2Bucket }) {}

  /** Someone changed something: be there within `?minutes=`. */
  async fetch(request: Request): Promise<Response> {
    const at = Date.now() + Number(new URL(request.url).searchParams.get("minutes")) * MINUTE;
    const set = await this.state.storage.getAlarm();
    if (set === null || set > at) await this.state.storage.setAlarm(at);
    return new Response();
  }

  async alarm(): Promise<void> {
    // Set first, so that a problem now doesn't mean that it never runs again.
    await this.state.storage.setAlarm(Date.now() + 15 * MINUTE);
    const db = await connect(this.env.DATABASE_URL);
    try {
      console.log("clean-up", JSON.stringify(await cleanUp(db, this.env.BOXES)));
      const next = await nextCleanUp(db);
      if (next) await this.state.storage.setAlarm(Math.min(Math.max(next.getTime() + 1000, Date.now() + MINUTE), Date.now() + DAY));
      else await this.state.storage.deleteAlarm();
    } finally {
      await db.end();
    }
  }
}

/** Never in the way of what someone is doing: the link is closed already, this only deletes the box sooner. */
export const cleanWithin = (cleaner: DurableObjectNamespace, minutes: number) =>
  cleaner.get(cleaner.idFromName("one")).fetch(`http://cleaner/?minutes=${minutes}`);
