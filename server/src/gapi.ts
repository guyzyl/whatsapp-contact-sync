import { google, Auth, people_v1 } from "googleapis";

import { SimpleContact } from "./interfaces";
import { retryTransient } from "./retry";
import { Base64 } from "./types";

const pageSize: number = 250;

export function generateGoogleAuthUrl(
  redirectUri: string,
  state: string
): string {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri
  );
  return oauth2Client.generateAuthUrl({
    access_type: "offline",
    scope: "https://www.googleapis.com/auth/contacts",
    state,
    prompt: "consent",
  });
}

export async function getOAuth2ClientFromCode(
  code: string,
  redirectUri: string
): Promise<Auth.OAuth2Client> {
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    redirectUri
  );
  const { tokens } = await oauth2Client.getToken(code);
  oauth2Client.setCredentials(tokens);
  return oauth2Client;
}

/**
 * People API photo URLs are 100px thumbnails by default. Contact photos end in
 * a size option (`.../contacts/<id>=s100`), and Google ignores the documented
 * `sz` parameter on them; other photo URLs take `sz`. Google never upscales,
 * so the result is at most the stored photo's size.
 */
export function photoUrlAtSize(url: string, size: number): string {
  if (/=s\d+$/.test(url)) return url.replace(/=s\d+$/, `=s${size}`);
  const sized = new URL(url);
  sized.searchParams.set("sz", String(size));
  return sized.toString();
}

export async function listContacts(
  auth: Auth.OAuth2Client
): Promise<SimpleContact[]> {
  const people: people_v1.People = google.people({ version: "v1", auth });

  let simpleContacts: SimpleContact[] = [];
  let nextPageToken = "";

  do {
    const res = await people.people.connections.list({
      resourceName: "people/me",
      pageSize: pageSize,
      personFields: "names,emailAddresses,phoneNumbers,photos",
      pageToken: nextPageToken,
    });

    nextPageToken = res.data.nextPageToken!;
    const connections = res.data.connections;

    const contacts = connections!
      .filter((connection) => connection.phoneNumbers)
      .map(
        (connection) =>
          <SimpleContact>{
            id: connection.resourceName,
            name: connection.names?.find((name) => name.displayName)?.displayName,
            // Keep the E.164 `canonicalForm` when Google could parse the number,
            // otherwise fall back to the raw `value` so numbers saved in a local
            // format (no +CC) are normalized later against the user's region
            // instead of being silently dropped.
            numbers: connection
              .phoneNumbers!.map(
                (phoneNumber) => phoneNumber.canonicalForm ?? phoneNumber.value
              )
              .filter((number): number is string => Boolean(number)),
            hasPhoto: !connection.photos // Check if photos contain only the "default" photo
              ?.map((photo) => photo.default)
              .every((v) => v === true),
            photoUrl: connection.photos?.find((photo) => photo.metadata?.primary)?.url,
          }
      );

    simpleContacts = simpleContacts.concat(contacts);
  } while (nextPageToken);

  return simpleContacts;
}

export async function updateContactPhoto(
  auth: Auth.OAuth2Client,
  resourceName: string,
  photo: Base64
): Promise<void> {
  const people: people_v1.People = google.people({ version: "v1", auth });

  // Setting a contact photo is idempotent, so transient 429/5xx responses and
  // network errors are safe to retry. Non-transient failures are rethrown and
  // handled by the per-contact error isolation in sync.ts instead of being
  // silently swallowed here.
  await retryTransient(() =>
    people.people.updateContactPhoto({
      resourceName: resourceName,
      requestBody: { photoBytes: photo },
    })
  );
}
