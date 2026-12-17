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
  // Syncs for the same WhatsApp account share one history, so overlapping runs
  // don't overwrite each other's entries.
  private static readonly loaded = new Map<string, Promise<SyncHistory>>();
  private saving: Promise<void> = Promise.resolve();

  private constructor(
    private readonly file: string,
    private readonly entries: Record<string, string>
  ) {}

  static load(dataDir: string, whatsappUser: string): Promise<SyncHistory> {
    const file = path.join(dataDir, "sync-history", `${whatsappUser}.json`);
    let history = SyncHistory.loaded.get(file);
    if (!history) {
      history = (async () => {
        let entries: Record<string, string> = {};
        try {
          entries = JSON.parse(await fs.promises.readFile(file, "utf8"));
        } catch {}
        return new SyncHistory(file, entries);
      })();
      SyncHistory.loaded.set(file, history);
    }
    return history;
  }

  isSynced(contactId: string, photo: string): boolean {
    return this.entries[contactId] === hashPhoto(photo);
  }

  record(contactId: string, photo: string): Promise<void> {
    this.entries[contactId] = hashPhoto(photo);
    // Save one at a time; each save writes all entries recorded so far.
    this.saving = this.saving.then(() => this.save());
    return this.saving;
  }

  private async save(): Promise<void> {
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
