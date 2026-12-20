# Self-hosting (production outline)

The `docker-compose.yml` in the repo root is for **local development only**: its secrets are public and `DEV_OTP` returns sign-in codes in API responses.

For production:

1. **Secrets.** Generate each with `openssl rand -base64 48`:
   - API: `JWT_SECRET`, `OTP_PEPPER`, `MATRIX_PASSWORD_PEPPER` (admin bot only), `INTERNAL_TOKEN`, `MATRIX_REGISTRATION_SHARED_SECRET`
   - Synapse: `registration_shared_secret` (same value as the API's), `macaroon_secret_key`, `form_secret`
   - The match-gate module's `internal_token` (same value as the API's `INTERNAL_TOKEN`)
2. **`DEV_OTP` unset**, and `SMTP_URL`, `MAIL_FROM` and `CONTACT_EMAIL` set so sign-in codes are emailed.
3. **Synapse on Postgres**, not SQLite. Set `server_name` to your domain and `public_baseurl` to its HTTPS URL.
4. **HTTPS** in front of both the API and Synapse (Caddy or nginx). Expose only `/_matrix/client` from Synapse. Keep `/_synapse/admin` reachable only from the API's private network.
5. Set `MATRIX_PUBLIC_URL` (what the apps use) and `MATRIX_INTERNAL_URL` (what the API uses). `MATRIX_PUBLIC_URL` must be https on the same host as the API (e.g. `https://api.example.org`): the apps refuse a chat server anywhere else.
6. Build the apps with the production API URL:
   - Android: `VINDHU_API_URL=https://api.example.com ./gradlew assembleRelease`, signed with your own upload keystore (see [RELEASING.md](RELEASING.md)). Release builds refuse to build without both.
   - iOS: set `VINDHU_API_URL` in `ios/project.yml` (or as an Xcode build setting) and archive with your team's signing.
7. Back up Postgres and Synapse's media and signing key. Message content is encrypted, so backups never hold readable chats.
