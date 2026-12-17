import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

import { SyncHistory } from "./syncHistory";

test("remembers synced contacts per WhatsApp photo", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whasync-history-"));
  try {
    const history = await SyncHistory.load(dataDir, "15551234567");
    await history.record("people/c1", "photo-a");

    assert.equal(history.isSynced("people/c1", "photo-a"), true);
    assert.equal(history.isSynced("people/c1", "photo-b"), false, "photo changed");
    assert.equal(history.isSynced("people/c2", "photo-a"), false, "other contact");

    const otherAccount = await SyncHistory.load(dataDir, "15557654321");
    assert.equal(otherAccount.isSynced("people/c1", "photo-a"), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test("overlapping syncs for one account keep each other's entries", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whasync-history-"));
  try {
    const [first, second] = await Promise.all([
      SyncHistory.load(dataDir, "15551234567"),
      SyncHistory.load(dataDir, "15551234567"),
    ]);
    await Promise.all([
      first.record("people/c1", "photo-a"),
      second.record("people/c2", "photo-b"),
    ]);

    const saved = JSON.parse(
      fs.readFileSync(path.join(dataDir, "sync-history", "15551234567.json"), "utf8")
    );
    assert.deepEqual(Object.keys(saved).sort(), ["people/c1", "people/c2"]);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
