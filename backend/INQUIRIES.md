# APG inquiry inbox

The homepage now submits to `POST /api/inquiries`, not the old copy-only preview. A confirmed receipt is returned only after D1 stores the inquiry. Requests are idempotent with a per-submission UUID; retries of the same payload return the same receipt, and changing an accepted payload requires a new inquiry. No account or customer/vehicle access is created by an inquiry.

`/inquiries` is the private inbox. Server access requires the existing `APG_OWNER_ID` or an ID in `APG_EDITOR_IDS`; customer memberships and scoped customer-staff permissions do not grant inquiry access. Each admin has independent durable read state. Opening a lead marks it read only for that account. New / In progress / Closed status is shared, revision-checked, and records the last updater. There are no deletion, outbound email, or SMS endpoints.

In-app notification banners on Garage and admin tools check for unread inquiries every 15 seconds while the page is visible, refresh on focus, and persist across sessions through D1. They do not request browser push permission, send device notifications while the site is closed, or send email/SMS.

Schema migration 0004 is additive: inquiries, inquiry_reads, inquiry_rate_limits. No existing records are altered or backfilled. No prior inquiry can be recovered from the former browser-only preview.

Public submission requires same-origin JSON, bounded fields and an empty honeypot. Repeated inquiries are capped at 10 per reply contact per hour and 300 globally per hour. Short-lived rate-limit records use rotating contact hashes; no client IP is collected. These are basic abuse limits, not a CAPTCHA or a guarantee against determined spam.

Verification: `node backend/build-release.mjs && node --test "backend/tests/*.test.mjs"`. Local browser QA uses a separate fixture outside this repository, never production identities or production data. Confirm hosted deployment and account access separately before claiming the Arturos can read the inbox.
