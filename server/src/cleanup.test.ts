import { test } from "node:test";
import assert from "node:assert/strict";

import { getFromCache, setInCache } from "./cache";
import { cleanupSession, restartWhatsApp } from "../routes/api";

test("concurrent WhatsApp restarts share one teardown and start", async () => {
  const id = `restart-test-${Date.now()}-${Math.random()}`;
  let finishDestroy!: () => void;
  const oldClient = {
    destroy: () => new Promise<void>((resolve) => (finishDestroy = resolve)),
  };
  setInCache(id, "whatsapp", oldClient);

  const started: object[] = [];
  const start = () => {
    const client = {};
    started.push(client);
    return client;
  };

  const first = restartWhatsApp(id, start);
  const second = restartWhatsApp(id, start);
  assert.equal(started.length, 0, "starts only after the old browser closes");
  finishDestroy();
  await Promise.all([first, second]);

  assert.equal(started.length, 1);
  assert.equal(getFromCache(id, "whatsapp"), started[0]);
});

test("cleanup swallows a rejecting client.destroy() and still clears the session", async () => {
  const id = `cleanup-test-${Date.now()}-${Math.random()}`;
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);

  setInCache(id, "whatsapp", {
    destroy: () => Promise.reject(new Error("browser already closed")),
  });
  setInCache(id, "gauth", {});
  setInCache(id, "ws", {});

  try {
    await cleanupSession(id);
    await new Promise((resolve) => setImmediate(resolve));
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }

  assert.deepEqual(unhandled, []);
  assert.equal(getFromCache(id, "whatsapp"), undefined);
  assert.equal(getFromCache(id, "gauth"), undefined);
  assert.equal(getFromCache(id, "ws"), undefined);
});
