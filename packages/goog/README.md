# goog

Gmail, Google Calendar and Google Contacts from the command line, through Google's own APIs.

```sh
goog mail search 'from:airline subject:booking newer_than:30d'
goog mail read 18c2f1e9a4b7d3c0
goog mail download 18c2f1e9a4b7d3c0         # its attachments
goog mail write --to sam@example.com -s "Friday" -b "Still on?"   # opens Gmail's compose window
goog cal create flight.ics hotel.ics
goog contacts list sam
goog contacts update "Sam Lee" --add-phone "+44 7700 900123"
```

Every command prints plain text, and `--json` where it lists things, so it works well as a tool for a coding agent: an agent can find a booking email, pull out the dates and put them in the calendar, without a browser and without an MCP server holding your Google session.

## Commands

| Command |  |
| --- | --- |
| `goog mail list`, `goog mail search <query>` | Recent messages, or a search in Gmail's query syntax. `-n` sets the count. |
| `goog mail read <id>`, `goog mail thread <id>` | A message, or a whole thread, as text. |
| `goog mail raw <id>` | Save a message's RFC 822 source. |
| `goog mail download <id>` | Save its attachments. |
| `goog mail open <id>` | Open it in Gmail. |
| `goog mail write` | Open Gmail's compose window with the fields filled in. Nothing is sent without you pressing Send. |
| `goog mail labels` | Every label. |
| `goog cal create <files..>` | Add the events in `.ics` files to your calendar. |
| `goog contacts list [query]` | Contacts, filtered by name, email or phone. |
| `goog contacts update <contact>` | Add or remove emails, phones, addresses and relations on one contact, keeping everything else. |
| `goog auth` | Sign in again. |

## Setup

goog talks to Google as an OAuth app you create in your own Google Cloud project, so no third party sees your mail. This takes about five minutes, once.

1. In the [Google Cloud console](https://console.cloud.google.com), create a project.
2. Under APIs and Services, Library, enable the **Gmail API**, **Google Calendar API** and **People API**.
3. Under APIs and Services, OAuth consent screen, set it up as **External**, and add your own Google account as a test user.
4. Under APIs and Services, Credentials, create an **OAuth client ID** of type **Desktop app**. Copy its client ID and secret.
5. Install and sign in:

   ```sh
   pnpm add -g @lavelle/goog
   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... goog auth
   ```

   A browser window asks you to allow access. goog listens on `localhost:8434` for the answer.

The client ID and secret are cached in `~/.config/goog-cli/client.json`, and the refresh token in `~/.config/goog-cli/token.json`, both readable only by you. Later runs need neither variable.

goog asks for these scopes: `gmail.modify` (goog only reads mail; it never sends or deletes), `calendar.events` and `contacts`.

While the consent screen is in Testing, Google expires refresh tokens after 7 days, so `goog auth` will be needed weekly. Publishing the app (it stays unverified, which is fine for your own use) removes that limit.

## Licence

MIT
