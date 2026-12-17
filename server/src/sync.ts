import WebSocket from "ws";
import { Auth } from "googleapis";
import { RateLimiter } from "limiter";
import { Client } from "whatsapp-web.js";

import { EventType, SyncOptions } from "../../interfaces/api";
import { listContacts, updateContactPhoto } from "./gapi";
import { downloadFile, loadContacts, WhatsAppUnavailableError } from "./whatsapp";
import { sendEvent, sendMessageAndWait } from "./ws";
import { SimpleContact } from "./interfaces";
import { getFromCache } from "./cache";
import { inferRegion, matchCandidates } from "./phone";
import { dataDir } from "./config";
import { SyncHistory } from "./syncHistory";
import { photosLookAlike } from "./similarity";

const getGooglePhotoAsBase64 = async (googleContact: SimpleContact): Promise<string | null> => {
  if (!googleContact.photoUrl) {
    return null;
  }
  const googlePhotoData = await fetch(googleContact.photoUrl);
  if (!googlePhotoData.ok) {
    throw new Error(`Google photo download failed with HTTP ${googlePhotoData.status}`);
  }
  const googlePhotoBlob = await googlePhotoData.blob();
  const googlePhotoArrayBuffer = await googlePhotoBlob.arrayBuffer();
  return googlePhotoArrayBuffer.byteLength !== 0 ? Buffer.from(googlePhotoArrayBuffer).toString("base64") : null;
}

export async function initSync(id: string, syncOptions: SyncOptions) {
  // The limiter is implemented due to Google API's limit of 60 photo uploads per minute per user
  const limiter = new RateLimiter({ tokensPerInterval: 1, interval: 1500 });

  const ws: WebSocket = getFromCache(id, "ws");
  const whatsappClient: Client = getFromCache(id, "whatsapp");
  const gAuth: Auth.OAuth2Client = getFromCache(id, "gauth");

  let googleContacts: SimpleContact[];
  let whatsappContacts: Map<string, string>;

  try {
    googleContacts = await listContacts(gAuth);
    whatsappContacts = await loadContacts(whatsappClient);
    sendEvent(ws, EventType.SyncProgress, {
      progress: 0,
      syncCount: 0,
      isManualSync: syncOptions.manual_sync === "true",
    });
  } catch (e) {
    console.error(e);
    if (ws.readyState === WebSocket.OPEN) {
      sendEvent(ws, EventType.SyncProgress, {
        progress: 0,
        syncCount: 0,
        error: "Failed to load contacts, please try again.",
      });
    }
    return;
  }

  let syncCount: number = 0;
  let failedCount: number = 0;
  let consecutiveUnavailable: number = 0;
  let photo: string | null = null;

  // The syncing user's own number tells us the default country to assume for
  // contacts saved without a `+CC` prefix.
  const region = inferRegion(whatsappClient.info?.wid?.user);

  // With DATA_DIR set, contacts already synced (or kept) with their current
  // WhatsApp photo are skipped unless the user asked to re-sync them.
  const whatsappUser = whatsappClient.info?.wid?.user;
  const history =
    dataDir && whatsappUser
      ? await SyncHistory.load(dataDir, whatsappUser)
      : undefined;
  const resync = syncOptions.resync === "true";

  // For some reason all of the contacts that don't have a photo are at the beginning of the array.
  // This causes the sync to feel slow since no photos show up on the UI.
  // To "fix" this, we shuffle the array so that the contacts without photos are spread out.
  const shuffledGoogleContacts = googleContacts.sort(() => Math.random() - 0.5);

  for (const [index, googleContact] of shuffledGoogleContacts.entries()) {
    if (ws.readyState !== WebSocket.OPEN) return; // Stop sync if user disconnected.

    const isManualSync = syncOptions.manual_sync === "true";

    if (!isManualSync && syncOptions.overwrite_photos === "false" && googleContact.hasPhoto)
      continue;

    // Guard each contact: initSync runs un-awaited, so a throw here (e.g. a bad
    // photo URL) would become an unhandled rejection that silently ends the
    // entire sync. Log it and move on to the next contact instead.
    try {
      for (const phoneNumber of googleContact.numbers) {
        let whatsappContactId: string | undefined;

        // Normalize the Google number and try it against the WhatsApp map along
        // with country-specific legacy spellings (e.g. Brazil's extra '9',
        // Mexico's mobile '1'), matching on the first candidate that hits.
        for (const candidate of matchCandidates(phoneNumber, region)) {
          whatsappContactId = whatsappContacts.get(candidate);
          if (whatsappContactId) break;
        }
        if (!whatsappContactId) continue;

        photo = await downloadFile(whatsappClient, whatsappContactId);
        consecutiveUnavailable = 0;
        if (photo === null) break;

        if (!resync && history?.isSynced(googleContact.id, photo)) {
          photo = null; // Don't show a skipped contact in the progress preview.
          break;
        }

        // Shown in the manual prompt, and compared with the WhatsApp photo below.
        let googlePhoto: string | null = null;
        if (isManualSync || (googleContact.hasPhoto && !resync)) {
          try {
            googlePhoto = await getGooglePhotoAsBase64(googleContact);
          } catch (e) {
            // Don't prompt without showing the photo the user would be replacing;
            // count the contact as failed instead.
            if (isManualSync) throw e;
            console.error(`Failed to download Google photo for ${googleContact.id}:`, (e as Error)?.message);
          }
        }

        // Google re-encodes uploaded photos, so compare how they look, not their bytes.
        if (!resync && googleContact.hasPhoto && googlePhoto && photosLookAlike(photo, googlePhoto)) {
          photo = null;
          break;
        }

        await limiter.removeTokens(1);

        if (isManualSync) {
          let message: any;
          try {
            message = await sendMessageAndWait(ws,
              EventType.SyncConfirm,
              EventType.SyncPhotoConfirm,
              {
                existingPhoto: googlePhoto,
                newPhoto: photo,
                contactName: googleContact.name,
              });
          } catch (e) {
            console.error("Error waiting for response message for manual sync confirmation", e);
            continue;
          }

          if (message.accept) {
            await updateContactPhoto(gAuth, googleContact.id, photo);
          }
        } else {
          await updateContactPhoto(gAuth, googleContact.id, photo);
        }

        // Also recorded when the user keeps the existing photo, so they aren't
        // asked again about the same WhatsApp photo.
        await history?.record(googleContact.id, photo);

        syncCount++;

        break;
      }
    } catch (e) {
      failedCount++;
      console.error(`Error syncing contact ${googleContact.id}:`, e);
      // If WhatsApp itself is gone, stop and say so instead of "completing".
      if (e instanceof WhatsAppUnavailableError && ++consecutiveUnavailable >= 3) {
        sendEvent(ws, EventType.SyncProgress, {
          progress: (index / googleContacts.length) * 100,
          syncCount,
          totalContacts: googleContacts.length,
          error: `Lost connection to WhatsApp after syncing ${syncCount} photos. Please restart the process.`,
          isManualSync,
        });
        return;
      }
    }

    sendEvent(ws, EventType.SyncProgress, {
      progress: (index / googleContacts.length) * 100,
      syncCount: syncCount,
      totalContacts: googleContacts.length,
      image: photo,
      isManualSync,
    });
    photo = null;
  }

  sendEvent(ws, EventType.SyncProgress, {
    progress: 100,
    syncCount: syncCount,
    error:
      failedCount > 0
        ? `${failedCount} contact(s) could not be synced due to errors.`
        : undefined,
  });

  ws.close();
}
