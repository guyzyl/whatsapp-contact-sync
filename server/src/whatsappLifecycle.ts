import { deleteFromCache, getFromCache, setInCache } from "./cache";

/*
  Every start and teardown of a session's WhatsApp client goes through here,
  one at a time per session, so two browsers never open the same saved profile:
  - Overlapping restarts share one operation, which stays pending until the new
    browser has launched, since destroy() can't close a browser that's still
    starting.
  - Any other operation waits for the pending one to settle first.
  Live clients are cached without a TTL, so an idle session can't drop a
  running browser from the cache; only a teardown removes them.
*/

interface Destroyable {
  destroy(): Promise<void>;
}

export interface StartedClient {
  client: Destroyable;
  /** Settles once the browser has launched or startup failed. */
  launched: Promise<void>;
}

type OpKind = "restart" | "teardown";
const pendingOps = new Map<string, { kind: OpKind; done: Promise<void> }>();

function queueOp(
  sessionID: string,
  kind: OpKind,
  op: () => Promise<void>
): Promise<void> {
  const pending = pendingOps.get(sessionID);
  if (pending?.kind === "restart" && kind === "restart") return pending.done;

  // Start right away when nothing is pending; otherwise run after it settles.
  const done: Promise<void> = (
    pending ? pending.done.catch(() => {}).then(op) : op()
  ).finally(() => {
    if (pendingOps.get(sessionID)?.done === done) pendingOps.delete(sessionID);
  });
  pendingOps.set(sessionID, { kind, done });
  return done;
}

async function closeCurrent(sessionID: string, only?: Destroyable) {
  const client = getFromCache(sessionID, "whatsapp");
  if (client === undefined || (only && client !== only)) return;
  deleteFromCache(sessionID, "whatsapp");
  try {
    await client.destroy();
  } catch (e) {}
}

/** Closes the session's current client, then starts and caches a new one. */
export function restartWhatsApp(
  sessionID: string,
  start: (id: string) => StartedClient
): Promise<void> {
  return queueOp(sessionID, "restart", async () => {
    await closeCurrent(sessionID);
    const { client, launched } = start(sessionID);
    setInCache(sessionID, "whatsapp", client, 0);
    await launched;
  });
}

/**
 * Closes the session's client. If `client` is given, closes it only if it's
 * still the current one, so a newer client isn't closed by mistake.
 */
export function teardownWhatsApp(
  sessionID: string,
  client?: Destroyable
): Promise<void> {
  return queueOp(sessionID, "teardown", () => closeCurrent(sessionID, client));
}
