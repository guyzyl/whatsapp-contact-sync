import crypto from "crypto";
import fs from "fs";
import path from "path";

/**
 * Remembers, per WhatsApp account, which WhatsApp photo each Google contact
 * was last synced with (or kept its existing photo over), so later syncs can
 * skip the contact until that photo changes. Stored as JSON in
 * `<dataDir>/sync-history/<whatsappUser>.json`.
 */
export class SyncHistory {
  private constructor(
    private readonly file: string,
    private readonly entries: Record<string, string>
  ) {}

  static async load(dataDir: string, whatsappUser: string): Promise<SyncHistory> {
    const file = path.join(dataDir, "sync-history", `${whatsappUser}.json`);
    let entries: Record<string, string> = {};
    try {
      entries = JSON.parse(await fs.promises.readFile(file, "utf8"));
    } catch {}
    return new SyncHistory(file, entries);
  }

  isSynced(contactId: string, photo: string): boolean {
    return this.entries[contactId] === hashPhoto(photo);
  }

  async record(contactId: string, photo: string): Promise<void> {
    this.entries[contactId] = hashPhoto(photo);
    try {
      await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
      // Write then rename, so a crash mid-write can't corrupt the history.
      const tmp = `${this.file}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify(this.entries));
      await fs.promises.rename(tmp, this.file);
    } catch (e) {
      console.error(
        "Failed to save sync history:",
        e instanceof Error ? e.message : "Unknown error"
      );
    }
  }
}

function hashPhoto(photo: string): string {
  return crypto.createHash("sha256").update(photo).digest("hex");
}
