import { test } from "node:test";
import assert from "node:assert/strict";

import { getFromCache, setInCache } from "./cache";
import { cleanupSession, restartWhatsApp } from "../routes/api";

type StartedClient = { destroy: () => Promise<void> };

function fakeStart() {
  const started: StartedClient[] = [];
  const launches: Array<() => void> = [];
  const start = () => {
    const client = { destroy: async () => {} };
    started.push(client);
    const launched = new Promise<void>((resolve) => launches.push(resolve));
    return { client, launched } as any;
  };
  return { start, started, launches };
}

test("concurrent WhatsApp restarts share one teardown and start", async () => {
  const id = `restart-test-${Date.now()}-${Math.random()}`;
  let finishDestroy!: () => void;
  const oldClient = {
    destroy: () => new Promise<void>((resolve) => (finishDestroy = resolve)),
  };
  setInCache(id, "whatsapp", oldClient);
  const { start, started, launches } = fakeStart();

  const first = restartWhatsApp(id, start);
  const second = restartWhatsApp(id, start);
  assert.equal(started.length, 0, "starts only after the old browser closes");
  finishDestroy();
  await new Promise((resolve) => setImmediate(resolve));
  launches[0]();
  await Promise.all([first, second]);

  assert.equal(started.length, 1);
  assert.equal(getFromCache(id, "whatsapp"), started[0]);
});

test("a restart during a pending browser launch waits for it", async () => {
  const id = `restart-launch-test-${Date.now()}-${Math.random()}`;
  const { start, started, launches } = fakeStart();

  const first = restartWhatsApp(id, start);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, 1);

  // The first browser is still launching, so it can't be destroyed yet.
  const second = restartWhatsApp(id, start);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, 1, "doesn't start a second browser mid-launch");

  launches[0]();
  await Promise.all([first, second]);

  // Once launched, a new restart replaces it as usual.
  const third = restartWhatsApp(id, start);
  await new Promise((resolve) => setImmediate(resolve));
  launches[1]();
  await third;
  assert.equal(started.length, 2);
  assert.equal(getFromCache(id, "whatsapp"), started[1]);
});

test("a restart during session cleanup waits for its teardown", async () => {
  const id = `restart-cleanup-test-${Date.now()}-${Math.random()}`;
  let finishDestroy!: () => void;
  setInCache(id, "whatsapp", {
    destroy: () => new Promise<void>((resolve) => (finishDestroy = resolve)),
  });
  const { start, started, launches } = fakeStart();

  const cleanup = cleanupSession(id);
  const restart = restartWhatsApp(id, start);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(started.length, 0, "waits for the old browser to close");

  finishDestroy();
  await cleanup;
  await new Promise((resolve) => setImmediate(resolve));
  launches[0]();
  await restart;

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
