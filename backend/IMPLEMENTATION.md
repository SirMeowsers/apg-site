# APG implementation

`backend/src/` contains the Worker API and the customer, public, and staff pages.
The build embeds the public site, blueprint gallery, model viewer, and Windows front-desk package in one local Worker artifact. See the root README for the build and test commands.

- The bulletin stores drafts, published jobs, archived jobs, and workload in D1-compatible storage. Photos use an R2-compatible binding.
- The customer Garage scopes vehicles and service history to account memberships. Staff write access is scoped separately from customer and bulletin access.
- The account, paperwork, invoice, inquiry, blueprint, and machine APIs are included. Repository tests exercise their handlers with synthetic identities and local SQLite and object fixtures.
- The application supports standalone APG accounts and a trusted Sites identity adapter. The latter requires an authenticated ingress that removes client-supplied identity headers.
- `drizzle/` is the versioned migration history. `backend/migration-tool/schema.js` is the Drizzle schema and `backend/schema.sql` is the earlier reference schema.
