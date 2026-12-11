# Messenger Production runbook

The Messenger integration is intentionally fail-closed: invalid webhook signatures receive `401`, and all credentials are server-only environment variables.

## Deploy configuration

The existing runtime configuration is store-aware: set `MESSENGER_PAGE_ID_<STORE>` and `MESSENGER_PAGE_ACCESS_TOKEN_<STORE>` for each active store, where `<STORE>` is the upper-case store slug with non-alphanumeric characters replaced by `_`. `MESSENGER_VERIFY_TOKEN` and `MESSENGER_APP_SECRET` are shared webhook credentials. `MESSENGER_WEBHOOK_URL` must be the public production URL ending in `/api/messenger/webhook`; do not use a preview deployment.

The Page access token must be issued for the exact `MESSENGER_PAGE_ID`. The app access token is used only by the production audit/configuration tool and is not used to send messages at runtime. Production derives the standard App token from `MESSENGER_APP_ID` and `MESSENGER_APP_SECRET`; `MESSENGER_APP_ACCESS_TOKEN` is only a compatibility fallback when the secret is intentionally unavailable. Do not put a User or Page token in that fallback variable.

## Verify and repair

Run the following with Production variables injected in a secure shell:

```bash
npm run audit:messenger-production -- --store=zhubei
```

It verifies the Meta app, that the Page token resolves to the configured Page, the Page webhook callback and subscribed fields, and that the Page is attached to the app (`subscribed_apps`). It is read-only and exits with code 2 when a setting is missing or drifted.

After reviewing its output, apply only the two reversible Graph configuration writes with:

```bash
npm run audit:messenger-production -- --store=zhubei --apply
npm run audit:messenger-production -- --store=zhubei
```

`--apply` updates the app's `page` subscription to `messages`, `messaging_postbacks`, `messaging_optins`, and `messaging_referrals`, then attaches the configured Page to the app. It does not grant permissions, submit the app for review, or alter Page roles; those require the appropriate Meta administrator in Business Manager.

To test actual Send API delivery, temporarily set `MESSENGER_SMOKE_TEST_PSID` to a consenting test user's Page-scoped ID and run `npm run audit:messenger-production -- --store=zhubei --send-smoke`. This is the only audit mode that sends a message.

## Runtime checks

Use Meta's webhook verification against `GET /api/messenger/webhook`. A valid verification request returns exactly `hub.challenge`. Incoming `POST` deliveries are authenticated with `X-Hub-Signature-256`; the route does not log message content or PSIDs. The existing `sendMessengerMessages()` adapter is the Send API entry point and uses each store's Page token.


## Self-service revocation and data deletion (PR #1755 draft)

The Login callback records only an app-scoped keyed subject fingerprint, bound to the grant's initiating time. Do not collect a store manager's Facebook password or use a customer's Page-scoped ID as the Login user's ID. Existing environment-only tokens lack that provenance: do not infer ownership or mass-delete records. Inventory/reconnect them through official OAuth before claiming complete public onboarding.

After the reviewed code and both additive migrations are explicitly released, a platform administrator can configure:

- Deauthorize Callback: `https://www.steamfoot.com/api/store-channels/messenger/deauthorize`
- Data Deletion Request: `https://www.steamfoot.com/api/store-channels/messenger/data-deletion`
- The deletion callback returns an opaque `confirmation_code` and same-origin status URL. The status is human-readable and contains no store names, ASIDs, PSIDs or tokens.

These are candidate URLs, not proof that they are currently deployed/configured in Meta. No production release or Meta configuration write has been performed for them. See [review packet](messenger-meta-review-packet.md) for required evidence and missing public-access approvals.

Both POST callbacks authenticate the bounded form `signed_request` with the App Secret; they do not need a staff session. A subject-row transaction coordinates revocation with selection/connection persistence. Older signed events cannot revoke a later fresh grant. A revoked Page retains a minimal routing tombstone so legacy environment credentials do not silently resume delivery. Ordinary replies and Utility templates check the live authorization immediately before each HTTP send; a request already in transport cannot be recalled. Preview delivery remains blocked.

Deletion removes the requester's Login grant credentials, Page name and pending Page lists. It does not treat that requester as every Page customer or delete a store's independent bookings/payments. Only pseudonymous revocation barriers, minimal disabled/Page-only routing keys and opaque lookup receipts remain; review the retention purpose in the existing privacy policy before public submission. Rotation of the v1 encryption/fingerprint key requires a reviewed rekey plan for persisted grants and barriers; do not change it ad hoc.

Tests: `npx vitest run src/__tests__/messenger-onboarding-integration.test.ts src/__tests__/meta-signed-request.test.ts`. Native runner: `node scripts/qa/messenger-native-postgres.mjs` starts/stops an owned private-socket server; the existing required PostgreSQL CI job now runs it. Native mode uses the same suite with `MESSENGER_ONBOARDING_PG_TESTS=1`, `QA_OWNED_PG_SOCKET` and `BOOKING_INTEGRATION_TEST_DATABASE_URL` restricted by the owned-private-socket guard, with `connection_limit=1`. Only use a disposable database. Evidence: [native lifecycle summary](verification/messenger-onboarding-20261211/meta-lifecycle-native-summary.json).

A persistent `MessengerManagedPage` Page-only barrier survives a store replacing its connection. Pages ever managed by self-service cannot resume environment-token fallback when the current store row points elsewhere; a fresh official OAuth connection is required. Its separate incremental migration is test-only until production migration is explicitly authorized.
