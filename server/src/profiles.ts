import fs from "fs";
import path from "path";

import { getFromCache } from "./cache";

/**
 * Deletes saved WhatsApp profiles (`<dataDir>/whatsapp/session-<id>`) whose
 * Express session no longer exists in `<dataDir>/sessions` and that have no
 * running client. Expired sessions can't reach their profile again, so it
 * would otherwise stay on disk, credentials included, indefinitely.
 */
export async function removeOrphanedWhatsAppProfiles(
  dataDir: string
): Promise<void> {
  const profilesDir = path.join(dataDir, "whatsapp");
  let entries: string[];
  try {
    entries = await fs.promises.readdir(profilesDir);
  } catch {
    return;
  }

  for (const entry of entries) {
    const id = entry.match(/^session-(.+)$/)?.[1];
    if (!id || getFromCache(id, "whatsapp") !== undefined) continue;
    if (fs.existsSync(path.join(dataDir, "sessions", `${id}.json`))) continue;

    await fs.promises.rm(path.join(profilesDir, entry), {
      recursive: true,
      force: true,
    });
  }
}
