<p align="center">
  <img src="docs/images/logo.svg" width="160" alt="Vindhu logo">
</p>

<h1 align="center">Vindhu<br>ވިންދު</h1>

A free, open-source marriage app with end-to-end encrypted chat, for Android and iOS.

- **Free to talk once you match.** No coins and no paywall on conversations. Spam is kept down by mutual interest, rate limits and blocking instead.
- **Chats are end-to-end encrypted.** Messages are encrypted on the phone with the [Matrix](https://matrix.org) protocol. The server only ever stores ciphertext.
- **Share only what you want.** Only name, gender, age and marital status are required. Your birth date is never shown, and you can hide your name until you and a match both choose to share.
- **No photos before a match.** Everyone customizes their card with a flower or sea scene and a colour instead. After a match, photos can be sent in the encrypted chat. One you receive stays covered until you tap it.
- **A "Verified" badge, if you want one.** Your ID card and a selfie are checked once, and others see only the badge. It's never needed to use the app.

> **Status:** iOS is on the [App Store](https://apps.apple.com/app/id6840902089). Android is in beta, in Google Play closed testing: join at [vindhu.date](https://vindhu.date).

## How it works

1. **Sign in with email.** The API emails a one-time code. Codes are stored hashed, expire after 5 minutes, and both guesses and emails are rate limited. New accounts need an address from a big mail provider (see `EMAIL_PROVIDERS` below), and everyone agrees to the terms of use once.
2. **Create a profile.** Required: name, gender, birth date and marital status. Optional: atoll and island, job, education, height, what you're looking for (marriage, not sure yet, friendship; men can also choose a second, third or fourth wife, and married women can only choose friendship) and an "about you". After sign-up, Edit profile offers more optional answers (smoking, children, moving islands, who you live with, exercise, early bird or night owl, personality) and up to five interests. There is no completion meter.
3. **Discover** people of the opposite gender, or, if you're looking for friendship, people of your own gender who are too; the two groups never see each other. There are filters for age, atoll, marital status and what they're looking for. **Send an interest**, save someone as a favourite, or choose *Not for me* to stop seeing them for a while. Anyone can be blocked or reported. *Take a break* hides you from everyone new until you come back; matches and chats stay.
4. When an interest is accepted, or both people send one, it's a **match**.
5. Once there's a match, each phone sets up its chat keys by itself while the app is open. The first person to open the chat creates an **encrypted Matrix room** and invites the other. A Synapse module ([`synapse/modules/vindhu_match_gate.py`](synapse/modules/vindhu_match_gate.py)) only allows invites between matched, unblocked people, one room per match, and refuses joins without an invite or any change that would open a room up. Unmatching or blocking deletes the room.
6. **Hidden names:** someone who hides their name shows as "Anonymous". In a chat, either person can tap *Share my name*. A hidden name appears once the other person has shared theirs too, or never hid it.
7. **Photos** go in the chat like messages: resized and re-encoded on the phone first (so no location or camera data is left), then encrypted by the Matrix SDK before upload. The server stores only the encrypted file. Photos are decrypted on the phone for viewing, and the app has no save or share button. Hold down a message or photo of yours to **unsend** it: the chat shows "Message removed" for both people.
8. **Check a chat's security** by comparing 7 emoji on a call or in person (it shows nobody is listening in, not who someone is), and **back up** your chats with a recovery key so a new phone gets your history.
9. **Get the "Verified" badge** (optional): [Didit](https://didit.me), a company that checks IDs, compares your ID card with a selfie. Vindhu then compares the card's name, birth date and gender with what you entered, and asks Didit to delete the check. One card works for one account. With the badge you can also choose *Verified people only*. It shows that the card is theirs, not whether someone is married or can be trusted.

What the server can and can't see is in [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Repository

| Path | What |
|---|---|
| `backend/` | API (Fastify, TypeScript, Postgres). Tests run on PGlite. |
| `synapse/` | Synapse config for local development, and the match-gate module |
| `android/` | Android app (Kotlin, Jetpack Compose, Matrix Rust SDK) |
| `ios/` | iOS app (SwiftUI, Matrix Rust SDK), project generated with XcodeGen |
| `web/` | The website at vindhu.date |
| `deploy/` | Production kit (Caddy, API, Synapse, Postgres) |
| `docs/` | Releasing, threat model, self-hosting |
| `ci/` | Screenshot scripts used by CI |

## Run it locally

```bash
docker compose up --build          # API :8080, Matrix :8008, Postgres
node backend/scripts/smoke.mjs     # end-to-end checks against the running stack
```

The dev stack returns sign-in codes in the API response (`DEV_OTP=true`) and the apps fill them in, so no email setup is needed.

**Backend tests:** `cd backend && npm ci && npm test` (Node 22.12+; on older 22.x set `NODE_OPTIONS=--experimental-require-module`).

**Android:** open `android/` in Android Studio, or run `./gradlew installDebug`. Debug builds reach the host at `10.0.2.2:8080`. Release builds need `VINDHU_API_URL` and an upload key (see [docs/RELEASING.md](docs/RELEASING.md)).

**iOS** (needs Xcode 26):

```bash
cd ios && brew install xcodegen && xcodegen generate && open Vindhu.xcodeproj
```

**Demo mode** runs debug builds on sample data with no server (release builds don't include it):

```bash
adb shell am start -n org.vindhu.app/.MainActivity -e demo chats -e theme dark
xcrun simctl launch booted org.vindhu.app -demo chats -theme dark
```

Screens: `welcome`, `terms`, `discover`, `detail`, `interests`, `chats`, `chat`, `verify`, `me`, `profile`.

## Running your own server

See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md). Besides the database, Matrix and secret settings:

| Variable | What |
|---|---|
| `SMTP_URL` | Where sign-in emails are sent from, as one URL, e.g. `smtp://user%40example.com:TOKEN@smtp.example.com:587`. An `smtp://` server must offer STARTTLS: mail is never sent unencrypted. Required in production: the API won't start without it unless `DEV_OTP` is on (then codes are only logged). |
| `MAIL_FROM` | Sender shown on sign-in emails, e.g. `Vindhu <noreply@example.com>` |
| `CONTACT_EMAIL` | Shown on the privacy, terms and account-deletion pages (`/privacy`, `/terms`, `/delete-account`) |
| `REVIEW_EMAIL`, `REVIEW_CODE` | Optional app-store review login: that email accepts that fixed 6-digit code and no email is sent |
| `REVIEW_CONTACTS` | Optional, comma-separated emails of your own test accounts: the review account's interests and reports then reach only them (about anyone else they look sent but go nowhere). It still sees everyone Discover would show it. Empty = no limit |
| `HIDDEN_EMAILS` | Optional, comma-separated emails of your own test accounts: Discover shows them only to each other and to the review account, never to anyone else. They see everyone, and people they send an interest to do see them |
| `ADMIN_EMAILS` | Comma-separated moderator emails. They sign in to the moderation dashboard at `/admin` on the API host (from the server's own network only; see `ADMIN_PUBLIC`) with an emailed code, and get an email when a report comes in. Unset = no dashboard. |
| `ADMIN_PUBLIC` | `true` opens `/admin` to the internet. Then an address that gets 5 wrong emails or codes in a day can't sign in for 7 days. Default: only the server's own network (LAN, Docker, loopback) can reach it, and never through Cloudflare. |
| `ADMIN_URL` | Dashboard link in report notices, e.g. `http://192.168.1.10:8480/admin`. Default: the API's public URL + `/admin`. |
| `REPORT_DISCORD_WEBHOOK` | Optional Discord webhook link (a secret). A notice that a report came in, without names or details, then goes to that channel, and by email only when Discord doesn't take it. |
| `APNS_KEY_FILE`, `APNS_KEY_ID`, `APNS_TEAM_ID` | Optional: notifications on iOS. An Apple push key (`.p8`) for your build of the app, its ID and your team's. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#notifications). |
| `FCM_SERVICE_ACCOUNT_FILE` | Optional: notifications on Android. The key file of a Google service account that may send through your Firebase project. |
| `RELAY_URL`, `RELAY_SECRET` | Optional: a small Cloudflare Worker ([deploy/relay](deploy/relay/worker.js)) that notifications, Discord notices and ID checks go through, so Apple, Google, Discord and Didit don't see the server's address. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#relay). |
| `DIDIT_API_KEY`, `DIDIT_WORKFLOW_ID`, `ID_CHECK_COUNTRY`, `ID_CHECK_CARD_NAME`, `ID_CHECK_MONTHLY_LIMIT` | Optional: the "Verified" badge, for people who have their ID card checked by Didit. Needs the relay and `HASH_KEY_FILE`. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#id-checks). |
| `HASH_KEY_FILE` | A file with 64 hex digits (`openssl rand -hex 32`), for the hashes of ID card numbers. Keep it out of the database's backups, and a copy somewhere safe. See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md#id-checks). |
| `PUSH_DIRECT` | `true` sends notifications straight from the server. Without this or a relay there are none. |
| `SITE_URL` | The public website, for links in emails and on the privacy and terms pages. The deploy kit sets it to `https://$DOMAIN` unless you set it. |
| `BLOCKED_WORDS` | Optional comma-separated words or phrases to keep off profiles, on top of the built-in list, for example in your language. Text with them is swapped for something silly. Whole words only. |
| `EMAIL_PROVIDERS` | Mail domains new accounts may use, comma-separated. Empty means the big providers (Gmail, iCloud, Outlook, Yahoo, Proton), which keeps out throwaway addresses; `any` accepts every address. Existing accounts always keep working. |

The apps only accept a chat server on the same HTTPS host as the API, so serve the Matrix client API from the API's host (the deploy kit does).

## CI

GitHub Actions cover the backend (typecheck, tests, the full Docker stack plus `smoke.mjs`), Android (debug build and screenshots on an emulator, and, on manual runs, a signed bundle when the upload key is configured) and iOS (simulator build and screenshots, and TestFlight uploads on manual runs).

## Roadmap

- [x] Push notifications that never say who or what
- [x] Optional "Verified" badge, from an ID card and a selfie
- [ ] Passkey sign-in

## License

Copyright © 2026 IridiumLotus

Vindhu is free software under the [GNU Affero General Public License](LICENSE), version 3 or any later version. You may use, study, change and share it, also commercially. If you publish an app made from this code, or run a changed version as a service for others, you must offer its users your full source code under the same license and say that you changed it.

The license doesn't cover the Vindhu name and logo. Please give your own app or service its own name and icon. See [NOTICE.md](NOTICE.md).
