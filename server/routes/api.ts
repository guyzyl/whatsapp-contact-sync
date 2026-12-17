import crypto from "crypto";
import express from "express";
import { Request, Response } from "express";
import WebSocket from "ws";
// @ts-ignore
import patch from "express-ws/lib/add-ws-method";

import { WAState } from "whatsapp-web.js";
import { Auth } from "googleapis";

import { SessionStatus, SyncOptions } from "../../interfaces/api";
import { initWhatsApp, StartedWhatsApp } from "../src/whatsapp";
import { initSync } from "../src/sync";
import {
  generateGoogleAuthUrl,
  getOAuth2ClientFromCode,
  restoreOAuth2Client,
} from "../src/gapi";
import { deleteFromCache, getFromCache, setInCache } from "../src/cache";
import { dataDir, enforcePayments } from "../src/config";
import { checkPurchase } from "../src/payments";

// Declared here rather than in typing-stubs/, which ts-node (npm run dev) doesn't load.
declare module "express-session" {
  interface SessionData {
    googleTokens: Auth.Credentials;
  }
}

// Based on https://github.com/HenningM/express-ws/issues/86
const router = express.Router({ mergeParams: true });
patch(router);

// WhatsApp starts and teardowns for a session run one at a time, so two
// browsers never open the same saved profile. Overlapping restarts share one
// operation, which stays pending until the new browser has launched, since
// destroy() can't close a browser that's still starting.
const pendingWhatsAppOps = new Map<
  string,
  { kind: "restart" | "cleanup"; done: Promise<void> }
>();

function queueWhatsAppOp(
  sessionID: string,
  kind: "restart" | "cleanup",
  op: () => Promise<void>
): Promise<void> {
  const pending = pendingWhatsAppOps.get(sessionID);
  if (pending?.kind === "restart" && kind === "restart") return pending.done;

  // Start right away when nothing is pending; otherwise run after it settles.
  const done: Promise<void> = (
    pending ? pending.done.catch(() => {}).then(op) : op()
  ).finally(() => {
    if (pendingWhatsAppOps.get(sessionID)?.done === done)
      pendingWhatsAppOps.delete(sessionID);
  });
  pendingWhatsAppOps.set(sessionID, { kind, done });
  return done;
}

async function destroyCachedWhatsApp(sessionID: string): Promise<void> {
  const client = getFromCache(sessionID, "whatsapp");
  if (client === undefined) return;
  deleteFromCache(sessionID, "whatsapp");
  try {
    await client.destroy();
  } catch (e) {}
}

export async function cleanupSession(sessionID: string): Promise<void> {
  await queueWhatsAppOp(sessionID, "cleanup", () =>
    destroyCachedWhatsApp(sessionID)
  );

  deleteFromCache(sessionID, "gauth");
  deleteFromCache(sessionID, "ws");
}

function cleanup(sessionID: string) {
  /*
    Cleanup the session and client objects.
    This is done with a timeout to prevent cleanup on websocket disconnect
      and re-connect (for example, during a page refresh).
  */
  const timeout = setTimeout(() => {
    void cleanupSession(sessionID);
  }, 5 * 60 * 1000); // 5 minutes.

  setInCache(sessionID, "cleanup", timeout);
}

router.get("/", (req: Request, res: Response) => {
  res.send("{}");
});

router.ws("/ws", (ws: WebSocket, req: Request) => {
  if (getFromCache(req.sessionID, "cleanup") !== undefined) {
    clearTimeout(getFromCache(req.sessionID, "cleanup"));
    deleteFromCache(req.sessionID, "cleanup");
  }

  ws.addEventListener("close", () => cleanup(req.sessionID));
  setInCache(req.sessionID, "ws", ws);
});

// Used by route guard
router.get("/status", async (req: Request, res: Response) => {
  const savedTokens = req.session.googleTokens;
  if (getFromCache(req.sessionID, "gauth") === undefined && savedTokens) {
    try {
      const gAuth = await restoreOAuth2Client(savedTokens);
      if (gAuth) {
        req.session.googleTokens = gAuth.credentials;
        setInCache(req.sessionID, "gauth", gAuth);
      } else {
        delete req.session.googleTokens;
      }
    } catch (e) {
      // Keep the tokens so a transient failure is retried on the next check.
      console.error(
        "Failed to restore Google login:",
        e instanceof Error ? e.message : "Unknown error"
      );
    }
  }

  let whatsappConnected = false;
  try {
    whatsappConnected =
      (await getFromCache(req.sessionID, "whatsapp")?.getState()) ===
      WAState.CONNECTED;
  } catch {}

  const status: SessionStatus = {
    whatsappConnected,
    googleConnected: getFromCache(req.sessionID, "gauth") !== undefined,
    enforcePayments,
    purchased: enforcePayments
      ? getFromCache(req.sessionID, "purchased")
      : true,
    syncHistory: dataDir !== undefined,
  };

  res.send(status);
});

export function restartWhatsApp(
  sessionID: string,
  start: (id: string) => StartedWhatsApp = initWhatsApp
): Promise<void> {
  return queueWhatsAppOp(sessionID, "restart", async () => {
    await destroyCachedWhatsApp(sessionID);
    const { client, launched } = start(sessionID);
    setInCache(sessionID, "whatsapp", client);
    await launched;
  });
}

router.get("/init_whatsapp", async (req: Request, res: Response) => {
  await restartWhatsApp(req.sessionID);
  res.send("{}");
});

router.get("/google_auth_start", (req: Request, res: Response) => {
  const state = crypto.randomBytes(16).toString("hex");
  setInCache(req.sessionID, "oauth_state", state);
  const redirectUri = `${req.protocol}://${req.get("host")}/api/google_callback`;
  const authUrl = generateGoogleAuthUrl(redirectUri, state);
  res.redirect(authUrl);
});

router.get("/google_callback", async (req: Request, res: Response) => {
  const { code, state, error } = req.query;

  if (error) {
    return res.redirect("/?error=google_auth_denied");
  }

  const storedState = getFromCache(req.sessionID, "oauth_state");
  if (!state || state !== storedState) {
    return res.redirect("/?error=invalid_state");
  }
  deleteFromCache(req.sessionID, "oauth_state");

  const redirectUri = `${req.protocol}://${req.get("host")}/api/google_callback`;
  try {
    const gAuth = await getOAuth2ClientFromCode(code as string, redirectUri);
    setInCache(req.sessionID, "gauth", gAuth);
    if (dataDir) req.session.googleTokens = gAuth.credentials;
    res.redirect("/options");
  } catch (e) {
    res.redirect("/?error=google_token_exchange_failed");
  }
});

router.get("/init_sync", (req: Request, res: Response) => {
  initSync(req.sessionID, req.query as SyncOptions);
  res.send("{}");
});

router.post("/check_purchase", async (req: Request, res: Response) => {
  const email = req.body.email;
  const purchased = await checkPurchase(email);
  setInCache(req.sessionID, "purchased", purchased);
  setInCache(req.sessionID, "email", email);
  res.send({ purchased });
});

export default router;
