# Security

Vindhu handles private conversations, so security reports are very welcome.

## Reporting a problem

Please report it privately: open this repository's **Security** tab and choose
**Report a vulnerability**. Don't open a public issue for it.

Include what you found, how to reproduce it, and what someone could do with it. You'll hear
back within a week. Please give us a reasonable time to fix it before you publish anything.

## In scope

- The API in `backend/`, the homeserver module in `synapse/` and the deploy kit in `deploy/`.
- The Android and iOS apps.

Only test against your own deployment (see `docs/SELF_HOSTING.md`), not the public service
or other people's accounts. What the design does and doesn't protect against is described in
`docs/THREAT_MODEL.md`; issues already listed there as known limits are not new reports.
