import { deleteFromCache, getFromCache } from "./cache";

export async function cleanupSession(sessionID: string): Promise<void> {
  if (getFromCache(sessionID, "whatsapp") !== undefined) {
    try {
      const client = getFromCache(sessionID, "whatsapp");
      deleteFromCache(sessionID, "whatsapp");
      await client.destroy();
    } catch (e) {}
  }

  deleteFromCache(sessionID, "gauth");
  deleteFromCache(sessionID, "ws");
}
