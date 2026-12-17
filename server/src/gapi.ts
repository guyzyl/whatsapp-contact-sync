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
 * Recreates an OAuth2 client from saved tokens and checks with Google that
 * the login is still valid. Returns `undefined` if Google no longer accepts
 * it (for example, it was revoked or the refresh token expired).
 */
export async function restoreOAuth2Client(
  tokens: Auth.Credentials
): Promise<Auth.OAuth2Client | undefined> {
  if (!tokens.refresh_token) return undefined;

  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET
  );
  // Omit the saved access token so getAccessToken() always refreshes with
  // Google; an unexpired access token would otherwise be trusted unchecked.
  oauth2Client.setCredentials({ refresh_token: tokens.refresh_token });
  try {
    await oauth2Client.getAccessToken();
  } catch (e) {
    const status = (e as { response?: { status?: number } })?.response?.status;
    if (status === 400 || status === 401) return undefined;
    throw e;
  }
  return oauth2Client;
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
