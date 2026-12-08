# Garage accounts and self-service vehicles

## Standalone owner access

APG serves its own sign-in, registration, shop-code activation and personal recovery forms at `/account`. New customers enter a first name and last initial during registration. They can edit both in their Garage. Staff passes and customer activation codes continue to use `/account?mode=claim`.

An authorized site operator can issue a private, one-time owner link when the owner first activates APG or loses both their password and personal recovery code. Keep the existing `APG_OWNER_ID` server setting. The owner role follows that canonical identity. Set the following three runtime values together through the site's private configuration interface.

| Runtime setting | Value |
| --- | --- |
| `APG_OWNER_EMAIL` | The independently verified owner email, trimmed and lowercased |
| `APG_OWNER_SETUP_EXPIRES` | The exact UTC expiry, for example the result of `new Date(Date.now()+47*3600000).toISOString()`. A pass can be usable for up to 48 hours. |
| `APG_OWNER_SETUP_HASH` | Lowercase hex SHA-256 of the UTF-8 text produced by `JSON.stringify(['apg-owner-access-v1', email, expires, code])` |

Generate `code` privately with Node's `randomBytes(24).toString('hex')`. Deliver `/account?mode=owner#code=<code>` on the APG origin to the verified owner through a private channel. Keep the raw code out of source, runtime configuration and logs. The owner enters their email, chooses a new password, and saves the personal recovery code displayed by APG.

Before delivery, same-origin `POST /api/auth/owner/check` with JSON `{email,code}` returns `{"ready":true}` for an unspent valid link and leaves it available. Redemption rotates the owner's password and personal recovery code, closes their old sessions and records the spent code in the same database transaction. A newly configured free email can receive the canonical owner identity. If the owner identity and target email already belong to two separate accounts, APG preserves both and asks the operator to verify the address. Reissue with a fresh code for every future recovery.

## Scope

Signed-in customers can add their own cars directly. A new personal Garage starts with empty service history and is isolated from existing shop customer records. No name, car label, VIN, email entered into a form, or client-selected ID claims an existing record.

`POST /api/garage/vehicles` requires `label` and accepts optional year, make, model, trim, engine, transmission, and body style. Unknown values never block adding a car. A transaction creates one personal customer container per authenticated Site identity, its membership, and the new car. Subsequent cars reuse the same container. Concurrent first saves cannot create duplicate containers. The limit is 50 personal cars. A revoked personal membership cannot be restored through self-add.

A separate optional flow requests access to existing APG history. Requests capture the trusted per-Site sign-in identity and contact email server-side. Only `APG_OWNER_ID` may review, decline, reopen, or approve requests. Linking an existing customer exposes that customer's full customer-visible car history, so the owner UI includes short-name and vehicle context and requires explicit verification. The customer and owner both see a random request reference; the owner must match it with the person through APG’s existing trusted contact before linking history. Names alone are never identity proof. Personal containers and shop-history memberships are distinct.

Declined requests remain available to the owner for reconsideration. Reopening grants no access. Each review is appended with the reviewer, decision, revision, and time; stale browser revisions cannot approve a reopened request.

## Names and presentation

Customer lookup is private to the approved owner and scoped staff. It displays first name and last initial plus vehicle context, never email or the sign-in identifier. `GET/POST /api/garage/profile` lets customers update that display name on their own personal Garage only. It does not rename a linked shop record or alter access. `APG_OWNER_DISPLAY_NAME` supplies a correctable display fallback for the already verified owner; it grants no privilege.

The Garage leads with car cards and service history, adds swipe and keyboard selection only for multiple cars, and collapses optional forms. Vehicle artwork uses inspected, attributed CC BY 4.0 source blueprints for R129, W140 and W202 only. The R129 reference is a 1992 AMG variant, not exact stock 1996; all source limitations and licenses are visible at /artwork. Unmatched vehicles show a neutral text placeholder. No generated car artwork remains. Staff controls sit beside the service-record form on desktop and stack on phones.

## Permission model

- `APG_OWNER_ID`: explicitly configured, verified per-Site user ID for private customer management and history linking.
- `APG_EDITOR_IDS`: JSON allowlist for public project and busy-meter editing. Separate from private customer permissions.
- `APG_CUSTOMER_STAFF_IDS` plus per-customer `staff_customer_access`: separately approved staff identities and assigned customers. This change grants none.
- No first-user admin, public bootstrap, automatic email match, invitation email, or shared password.
- The Site remains publicly visitable; all personal data and writes require authenticated per-record authorization.

Never substitute the Sites account owner UUID for the per-Site sign-in ID. Verify the intended person's current `/api/me` response in their authenticated browser and match the email before configuring roles. Keep identity values in Sites runtime settings, not source.

## Validation

`node backend/build-release.mjs`
`node --test "backend/tests/*.test.mjs"`
`node --check dist/server/index.js`

Tests use actual SQLite with the generated migrations and a transactional D1 adapter. They cover anonymous and cross-origin rejection, customer isolation, no client-supplied authority, same-label isolation, concurrent first cars, revocation, bounded car counts, request review races, rollback, reopen audit history, frontend state, and duplicate clicks.

Hosted authenticated writes are not exercised by these unit tests. Do not create invented cars or real customer grants merely to test production. Confirm the signed-in Add vehicle UI and configured owner controls after deployment.
