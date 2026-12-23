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
   - `SITE_URL`: your public website, used for links in emails and to check that waitlist sign-ups come from your own page. The kit defaults it to `https://$DOMAIN`.
   - `TURNSTILE_SECRET`: a Cloudflare Turnstile secret key. The website's waitlist ("notify me") form needs a passed Turnstile check, so bots can't use it to email strangers; without the key the form is switched off. Only matters if you serve the `web/` page, which the kit doesn't.
   - `BLOCKED_WORDS`: comma-separated words or phrases to keep off profiles, on top of the built-in list (for example in your language). Text with them is swapped for something silly. Whole words only.
   - `ADMIN_EMAILS`: comma-separated moderator emails for the dashboard at `/admin` on the API host. Empty = no dashboard.
   - `ADMIN_PUBLIC`: by default the dashboard only answers requests from the server's own network (never from Docker's gateway address, which Docker can hand outside visitors' connections from). The kit publishes no API port, so behind its Caddy the dashboard can't be reached from outside unless you set this to `true` (then repeated wrong sign-ins ban the address for a while). Keep it off if you can: on the internet, someone who knows a moderator's address and sends from several networks can use up that address's sign-in codes (5 an hour, 2 from one network) and keep them out for a while. Signing in from the server's own network has its own count and still works, and behind a VPN or tunnel with access control it can't happen.
   - `ADMIN_URL`: dashboard link in report emails. Default: `MATRIX_PUBLIC_URL` + `/admin`.

**IPv4 only.** The kit's Caddy answers on IPv4. Docker would pass every IPv6 visitor on under one address, so one of them could use up the sign-in limits of all the others. Point only A records at your server, no AAAA ones. (Behind Cloudflare, visitors can still use IPv6.)

**Proxies in front of Caddy.** Rate limits (sign-in codes, Matrix login) and dashboard bans depend on the visitor's address. The API only believes that address from proxies on the server's own network (loopback and private addresses), so keep the kit's Caddy as the only thing that talks to the API and Synapse. Caddy passes on the address that connected to it, which is the visitor's own when DNS points straight at your server (the default). If anything else sits in front of Caddy, such as a Cloudflare Tunnel (its connector has to target Caddy, to keep the Synapse routing and the `/internal` and admin blocks) or Cloudflare's proxy, every visitor would look like that one address, and one person could use up everyone's sign-in limits. Then tell Caddy which addresses that proxy connects from: set `TRUSTED_PROXIES` in `deploy/.env`, separated by spaces inside double quotes (the quotes are required with more than one, or `setup.sh` stops), and run `setup.sh` again. Caddy then takes the visitor's address from the `CF-Connecting-IP` header that Cloudflare sets, so this only works with Cloudflare.
   - Cloudflare's proxy: every range listed at https://www.cloudflare.com/ips/ (IPv4 and IPv6). The format is `TRUSTED_PROXIES="173.245.48.0/20 103.21.244.0/22"`, but those are only the first two: list them all.
   - Cloudflare Tunnel: the address the connector reaches Caddy from, for example a fixed address for the connector's container on the kit's Docker network.
   - Never list an address that visitors can connect from, or anyone could pick the address they're counted under. While ports 80 and 443 are open to the internet, don't list Docker's network, its gateway or a whole private range: Docker can hand visitors' connections to Caddy from its own gateway address.

The kit's Caddyfile adds HSTS (`max-age=31536000; includeSubDomains`, which covers every subdomain of your domain, so serve them all over HTTPS), `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY` to both hosts.
