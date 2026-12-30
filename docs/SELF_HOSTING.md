# Self-hosting (production outline)

The `docker-compose.yml` in the repo root is for **local development only**: its secrets are public and `DEV_OTP` returns sign-in codes in API responses.

For production:

1. **Secrets.** Generate each with `openssl rand -base64 48`:
   - API: `JWT_SECRET`, `OTP_PEPPER`, `MATRIX_PASSWORD_PEPPER` (admin bot only), `INTERNAL_TOKEN`, `MATRIX_REGISTRATION_SHARED_SECRET`
   - Synapse: `registration_shared_secret` (same value as the API's), `macaroon_secret_key`, `form_secret`
   - The match-gate module's `internal_token` (same value as the API's `INTERNAL_TOKEN`)
2. **`DEV_OTP` unset**, and `SMTP_URL`, `MAIL_FROM` and `CONTACT_EMAIL` set so sign-in codes are emailed. `SMTP_URL` is required in production: without it (and without `DEV_OTP`) the API refuses to start. `deploy/setup.sh` stops and asks for it before starting the stack.
3. **Synapse on Postgres**, not SQLite, with its own database login that can't reach the API's database (the kit makes one, `synapse`, and `setup.sh` moves older installs over). Set `server_name` to your domain and `public_baseurl` to its HTTPS URL.
4. **HTTPS** in front of both the API and Synapse (Caddy or nginx). Expose only `/_matrix/client` from Synapse. Keep `/_synapse/admin` reachable only from the API's private network.
5. Set `MATRIX_PUBLIC_URL` (what the apps use) and `MATRIX_INTERNAL_URL` (what the API uses). `MATRIX_PUBLIC_URL` must be https on the same host as the API (e.g. `https://api.example.org`): the apps refuse a chat server anywhere else.
6. Build the apps with the production API URL:
   - Android: `VINDHU_API_URL=https://api.example.com ./gradlew assembleRelease`, signed with your own upload keystore (see [RELEASING.md](RELEASING.md)). Release builds refuse to build without both.
   - iOS: set `VINDHU_API_URL` in `ios/project.yml` (or as an Xcode build setting) and archive with your team's signing.
7. Back up Postgres and Synapse's media and signing key. Message content is encrypted, so backups never hold readable chats.
8. **Optional API settings.** The deploy kit passes these through from `deploy/.env` (`setup.sh` writes commented examples):
   - `SITE_URL`: your public website, used for links in emails and on the privacy and terms pages. The kit defaults it to `https://$DOMAIN`.
   - `BLOCKED_WORDS`: comma-separated words or phrases to keep off profiles, on top of the built-in list (for example in your language). Text with them is swapped for something silly. Whole words only.
   - `ADMIN_EMAILS`: comma-separated moderator emails for the dashboard at `/admin` on the API host. Empty = no dashboard.
   - `ADMIN_PUBLIC`: by default the dashboard only answers requests from the server's own network (never from Docker's gateway address, which Docker can hand outside visitors' connections from). The kit publishes no API port, so behind its Caddy the dashboard can't be reached from outside unless you set this to `true` (then repeated wrong sign-ins ban the address for a while). Keep it off if you can: on the internet, someone who knows a moderator's address and sends from several networks can use up that address's sign-in codes (5 an hour, 2 from one network) and keep them out for a while. Signing in from the server's own network has its own count and still works, and behind a VPN or tunnel with access control it can't happen.
   - `ADMIN_URL`: dashboard link in report notices. Default: `MATRIX_PUBLIC_URL` + `/admin`.
   - `REPORT_DISCORD_WEBHOOK`: a Discord webhook link. Report notices (no names or details) then go to that channel, and by email only when Discord doesn't take them. Keep the link secret: anyone who has it can post there.

**IPv4 only.** The kit's Caddy answers on IPv4. Docker would pass every IPv6 visitor on under one address, so one of them could use up the sign-in limits of all the others. Point only A records at your server, no AAAA ones. (Behind Cloudflare, visitors can still use IPv6.)

**Proxies in front of Caddy.** Rate limits (sign-in codes, Matrix login) and dashboard bans depend on the visitor's address. The API only believes that address from proxies on the server's own network (loopback and private addresses), so keep the kit's Caddy as the only thing that talks to the API and Synapse. Caddy passes on the address that connected to it, which is the visitor's own when DNS points straight at your server (the default). If anything else sits in front of Caddy, such as a Cloudflare Tunnel (its connector has to target Caddy, to keep the Synapse routing and the `/internal` and admin blocks) or Cloudflare's proxy, every visitor would look like that one address, and one person could use up everyone's sign-in limits. Then tell Caddy which addresses that proxy connects from: set `TRUSTED_PROXIES` in `deploy/.env`, separated by spaces inside double quotes (the quotes are required with more than one, or `setup.sh` stops), and run `setup.sh` again. Caddy then takes the visitor's address from the `CF-Connecting-IP` header that Cloudflare sets, so this only works with Cloudflare.
   - Cloudflare's proxy: every range listed at https://www.cloudflare.com/ips/ (IPv4 and IPv6). The format is `TRUSTED_PROXIES="173.245.48.0/20 103.21.244.0/22"`, but those are only the first two: list them all.
   - Cloudflare Tunnel: the address the connector reaches Caddy from, for example a fixed address for the connector's container on the kit's Docker network.
   - Never list an address that visitors can connect from, or anyone could pick the address they're counted under. While ports 80 and 443 are open to the internet, don't list Docker's network, its gateway or a whole private range: Docker can hand visitors' connections to Caddy from its own gateway address.

The kit's Caddyfile adds HSTS (`max-age=31536000; includeSubDomains`, which covers every subdomain of your domain, so serve them all over HTTPS), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY` to both hosts.

## Notifications

Optional. Without them the apps work as usual and don't offer notifications. A notification never says more than that there's something new (see [THREAT_MODEL.md](THREAT_MODEL.md#notifications)). Apple and Google only accept notifications from an app's own maker, so this needs your own builds of the apps, with your own app ID (`APP_ID`, default `org.vindhu.app`).

Put the key files in `deploy/keys/` (never in git; the API must be able to read them) and set these in `deploy/.env`:

- **iOS:** developer.apple.com → Identifiers → your app → turn on *Push Notifications*. Then Keys → **+** → *Apple Push Notifications service*, for **Production**. Download the `.p8` (only once).
  `APNS_KEY_FILE=/keys/<file>.p8`, `APNS_KEY_ID=<its ID>`, `APNS_TEAM_ID=<your team>`. TestFlight and the App Store both use Apple's production service; a build run straight from Xcode doesn't, and gets no notifications.
- **Android:** a Firebase project with an Android app under your app ID. The app needs its `google-services.json` when it is built (see [RELEASING.md](RELEASING.md)). The server needs the key of a service account with only the role *Firebase Cloud Messaging API Admin*.
  `FCM_SERVICE_ACCOUNT_FILE=/keys/<file>.json`

Then choose how they go out: `PUSH_DIRECT=true` sends them straight from your server, or set up the relay below. With neither, there are none.

The API says at start which of the two are on. To send directly, the server has to reach `api.push.apple.com`, `fcm.googleapis.com` and `oauth2.googleapis.com`. New messages also need the match-gate module from this repo in Synapse (the kit has it).

### Relay

Whoever a server contacts sees its address. If yours shouldn't be known to Apple, Google, Discord and Didit, let `deploy/relay/worker.js` stand in between. It's a Cloudflare Worker (the free plan is enough) that passes requests on to those four and nowhere else, and only with your secret. The API still holds the keys and signs everything; the relay keeps and logs nothing. They do still learn the name of the domain the relay is on: Cloudflare adds it to every request. If your server's DNS records point straight at it, put the relay on a domain that has nothing to do with it, or anyone can look the address up. The link in Discord notices (`ADMIN_URL`) names a host too. Cloudflare carries the requests, so it could see what is in them. For a notification that's never more than that there's something new for a phone. With ID checks (below) it's also your Didit key and what a card says.

1. Make a secret and its hash: `S=$(openssl rand -hex 32); echo "$S"; printf %s "$S" | sha256sum`
2. Create a Worker from `deploy/relay/worker.js` with the variable `SECRET_SHA256` set to the hash, on a host name of its own (such as `relay.example.org`). Turn its `workers.dev` address off. Leave Workers Logs off: phone addresses are part of the paths. Set a [placement region](https://developers.cloudflare.com/workers/configuration/placement/) if the nearest Cloudflare city would say too much.
3. In `deploy/.env`: `RELAY_URL=https://relay.example.org` and `RELAY_SECRET=` the secret.

When the relay can't be reached or its settings are wrong, notifications wait or are dropped and report notices go by email. Nothing falls back to a direct connection.

### Status page

`deploy/status/worker.js` is a small Cloudflare Worker (the free plan is enough) that looks every minute whether your app, chats and website answer. It shows that on a page of its own, which keeps working when your server doesn't, and can send you a Discord notice when something stops and when it's back. The page says nothing about your server beyond "Working" and "Not working".

1. Make a D1 database with one table: `CREATE TABLE status (id INTEGER PRIMARY KEY, data TEXT NOT NULL)`.
2. Create a Worker from `deploy/status/worker.js` with that database bound as `DB`, a cron trigger of `* * * * *`, and a host name of its own (such as `status.example.org`). Turn its `workers.dev` address off.
3. Set the variables `API_URL` (`https://api.example.org`), `SITE_URL` (`https://example.org`), `PAGE_URL` (the status page's own address) and `CONTACT` (an email address, optional). The front page of the website must answer directly, without a redirect. If you have no website, set `SITE_URL` to a page that you do have.
4. For the notices, add your Discord webhook link as the secret `DISCORD_WEBHOOK`. Within a minute you get a message that they're on.

Cloudflare's free plan stops all Workers of an account together after 100,000 requests a day, also refused ones. Someone who floods the status page could so stop the relay until the next day (notifications and ID checks, not chats). Only requests that reach a Worker count, so let Cloudflare turn floods away first (Security > Security rules, both work on the free plan):

- A custom rule that blocks whatever doesn't carry the start of your relay secret: `http.host eq "relay.example.org" and not starts_with(http.request.headers["x-relay-secret"][0], "<its first 16 characters>")`. Never put the whole secret in a rule. Change the rule first when you change the secret, or nothing gets through.
- A rate-limit rule for the status page's host name, such as 10 requests in 10 seconds from one address.

Many addresses together can still use the allowance up. The paid plan has room for that.

The apps link to `https://status.vindhu.date`; change that in `Links.kt` and `ErrorRetryView.swift` if you build your own.

### ID checks

Optional: people can have their ID card and a selfie checked by [Didit](https://didit.me), and get a "Verified" badge. Off unless you set it up, and always optional for them.

1. Set up the relay above: ID checks only go through it. If you had one before ID checks existed, update it from `deploy/relay/worker.js` and keep its `SECRET_SHA256`.
2. At Didit, make a workflow with ID verification (identity cards of one country), passive liveness and face match, where everything unclear is declined. Have it return the name, document type, number, issuing country, birth date and gender, and nothing else. Expired cards should be declined (their default). In the settings, turn off the use of your checks for training their models and the sharing of fraud signals with other customers, and pick the shortest time they keep data: the server has every check deleted right away, but can't while it's offline.
3. Make an API key that can read and write sessions, read decisions and write users (to delete them). Don't limit it to an IP address: the relay's changes.
4. Didit learns the API's address (`https://<your API>/id-check-done`), to send people back to. If the name leads straight to your server, that says where it is.
5. Make the key for the hashes of card numbers: `(umask 077; openssl rand -hex 32 > deploy/keys/hash.key); chown 1000 deploy/keys/hash.key` (the API runs as user 1000 in the kit and has to be able to read it), and `HASH_KEY_FILE=/keys/hash.key` in `deploy/.env`. **Never back it up together with the database**: someone with both, and `OTP_PEPPER`, could find the card numbers by trying them all. Keep a copy somewhere else, such as a password manager. Without this exact key the API won't start on this database again. If it's really lost, the hashes are worthless: `UPDATE users SET card_hash = NULL; UPDATE profiles SET id_checked_at = NULL, checked_only = false, full_name = NULL; UPDATE left_blocks SET left_card = NULL; UPDATE left_people SET left_card = NULL; UPDATE reports SET left_card = NULL; DELETE FROM hash_key_check;` lets you start with a new one, and everyone has to have their card checked again.
6. In `deploy/.env`: `DIDIT_API_KEY=`, `DIDIT_WORKFLOW_ID=`, `ID_CHECK_COUNTRY=` (three letters, as on a passport), and if you like `ID_CHECK_CARD_NAME=` (what the apps call the card), `ID_CHECK_MONTHLY_LIMIT=` (30 unless set; checks cost money, and ones that end before anything was checked don't count) and `ID_CHECK_DAILY_LIMIT=` (10 unless set, and 3 for each person, so a few accounts can't use up a month's in a day). Moderators get a notice when a limit is reached, once a day at most, and can set another one for that day or month under "ID checks" in the dashboard.
7. The server's own privacy page then says so by itself, with a link to Didit's privacy notice. If you have another privacy policy, say so there too.

If you had ID checks before `HASH_KEY_FILE` existed: no new ones start until you set it. The hashes you have are brought along at the next start, and nobody has to be checked again. Backups from before still have the old ones, and so can PostgreSQL's write-ahead log for a while, and its message log if a card was ever used twice.

The API says at start whether they're on. When you turn them off, leave the key in until `SELECT count(*) FROM id_checks WHERE delete_at IS NOT NULL` is 0, or the last ones aren't deleted at Didit.
