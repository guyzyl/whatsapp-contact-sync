# WhatsApp Contact Sync

<p align="center">
    <img src="web/public/logo.png" alt="logo" width="150"/>
</p>

<p align="center">
    <a href="https://www.buymeacoffee.com/guyzyl">
        <img
            src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png"
            alt="Buy Me A Coffee"
            width="220px"
        />
    </a>
</p>

A simple web app for syncing the profile pictures from WhatsApp to Google Contacts.\
The app matches contacts based on their phone numbers, and utilizes
[whatsapp-web.js](https://github.com/pedroslopez/whatsapp-web.js) and [Google People API](https://developers.google.com/people) to update the profile picture in Google Contacts.

## Demo

<p align="center">
    <img src="https://user-images.githubusercontent.com/3015856/214192748-1681d9be-201a-4ffc-b8da-79857718b7eb.gif" width="600"/>
</p>

## Why Was This Developed?

Whenever someone used to call me or I looked them up in my contacts, they all apear as colorful circles with a single letter in it.\
The annoying part is that every single person I know has a WhatsApp account which has a profile picture. They are both based on the same phone number but the picture is only available in one of them.\
In order to fix this grievence I developed this app which allows anyone to sync their contacts photos from WhatsApp to Google Contacts.

## How To Use

The app is extremley easy to use (and self explantory):

1. Go to [whasync.com](https://whasync.com/)
2. Press "Get Started"
3. Scan the QR code with WhatsApp to authorize it
4. Connect you Google account
5. Choose you sync options
6. That's it :)

The whole process is very simple and automated, so you don't need to worry about anything else.\
Setting up should take less then a minute, and syncing should take about 1 second per photo (due to Google's API rate limitiations of 60 requests per user per minute)

## How to Run Locally

In order for the backend to function, it requires an OAuth 2.0 client ID and secret.\
Since (for obvious reasons) this is a private app, you will need to create one for your own.\
You can see instructions on how to do that [here](https://developers.google.com/workspace/guides/create-credentials).\
Once you do that, create the file `server/.env`, and set the following environment variables:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`

You also need to add the following **Authorized Redirect URI** to your OAuth 2.0 client in the [Google Cloud Console](https://console.cloud.google.com) based on how you are running the app:

EXAMPLES:
- Local dev: `http://localhost:8080/api/google_callback`
- Docker (port 80): `http://localhost/api/google_callback`
- Production: `https://<your-domain>/api/google_callback`

Once that's done, you can go ahead and run the app:

```bash
# Run backend
cd server
npm install
npm run dev

# Run web app
cd web
npm install
npm run dev
```

The server build uses TypeScript 7. Both packages also install Microsoft's
`@typescript/typescript6` compatibility package under the `typescript` alias
because `ts-node` and `vue-tsc` still require the JavaScript compiler API.
The `@typescript/native` alias provides TypeScript 7's `tsc` executable.

## Run with Docker Compose

After creating `server/.env` (see above), build and start the app:

```bash
docker compose up --build -d
```

Then open [http://localhost](http://localhost). To use a different host port, run
`WEB_PORT=8080 docker compose up --build -d` and register
`http://localhost:8080/api/google_callback` as the redirect URI instead.

Sessions and the WhatsApp and Google logins are stored in the `whasync_data`
volume, so they survive container restarts and rebuilds. Sessions last 30 days
by default; set `SESSION_MAX_AGE_HOURS` to change it (for example,
`SESSION_MAX_AGE_HOURS=168 docker compose up -d`). While your Google OAuth app
is in "Testing" publishing status, Google expires its login after 7 days
regardless. Optionally, set `SESSION_SECRET` in `server/.env` to a long random
value; it signs the session cookie and encrypts the stored sessions. The volume
contains your WhatsApp and Google credentials, so treat it (and any backups of
it) as sensitive.

With Compose, the app also remembers which contacts were synced, or kept
their existing photo in a manual sync, along with the WhatsApp photo used.
Later syncs skip those contacts until their WhatsApp photo changes. Contacts
whose Google photo already looks the same as their WhatsApp photo are skipped
too, with or without Compose. To include them anyway, turn on "Re-sync
previously synced contacts" in the sync options.

```bash
docker compose logs -f   # View logs
docker compose down      # Stop (keeps saved logins)
docker compose down -v   # Stop and delete saved logins
```
