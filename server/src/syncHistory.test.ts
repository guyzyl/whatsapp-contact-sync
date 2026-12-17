import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

import { SyncHistory } from "./syncHistory";

test("remembers synced contacts per WhatsApp photo across loads", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whasync-history-"));
  try {
    const history = await SyncHistory.load(dataDir, "15551234567");
    await history.record("people/c1", "photo-a");

    const reloaded = await SyncHistory.load(dataDir, "15551234567");
    assert.equal(reloaded.isSynced("people/c1", "photo-a"), true);
    assert.equal(reloaded.isSynced("people/c1", "photo-b"), false, "photo changed");
    assert.equal(reloaded.isSynced("people/c2", "photo-a"), false, "other contact");

    const otherAccount = await SyncHistory.load(dataDir, "15557654321");
    assert.equal(otherAccount.isSynced("people/c1", "photo-a"), false);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
