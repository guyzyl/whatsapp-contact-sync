import { test } from "node:test";
import assert from "node:assert/strict";

import { getFromCache, setInCache } from "./cache";
import { cleanupSession } from "../routes/api";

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
