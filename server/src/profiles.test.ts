import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";

import { deleteFromCache, setInCache } from "./cache";
import { removeOrphanedWhatsAppProfiles } from "./profiles";

test("removes only WhatsApp profiles whose session has expired and isn't in use", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "whasync-profiles-"));
  const id = (name: string) => `${name}-${path.basename(dataDir)}`;
  const profile = (name: string) =>
    path.join(dataDir, "whatsapp", `session-${id(name)}`);

  fs.mkdirSync(path.join(dataDir, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "sessions", `${id("active")}.json`), "{}");
  for (const name of ["active", "expired", "running"])
    fs.mkdirSync(profile(name), { recursive: true });
  setInCache(id("running"), "whatsapp", {});

  try {
    await removeOrphanedWhatsAppProfiles(dataDir);

    assert.equal(fs.existsSync(profile("active")), true);
    assert.equal(fs.existsSync(profile("expired")), false);
    assert.equal(fs.existsSync(profile("running")), true);
  } finally {
    deleteFromCache(id("running"), "whatsapp");
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
