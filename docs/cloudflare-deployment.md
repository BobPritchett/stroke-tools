# Cloudflare Deployment

## Proposed services

- Cloudflare Worker with Static Assets for the React capture and administration UI.
- Worker API routes for ephemeral sessions, upload, listing, download, and deletion.
- D1 for searchable submission metadata and authorization records.
- A private R2 bucket for compressed recording documents and generated previews.
- Turnstile for public submission and administrator login abuse protection.
- Worker secrets for administrator credential verification and ephemeral token hashing.

## Ephemeral participant sessions

The application does not create accounts, cookies, participant identifiers, or
persistent browser state. When the Worker phase lands, it may return a
cryptographically random bearer token that the React application retains only
in page memory. D1 stores only a hash. The token permits listing or deleting
submissions while that page session remains open. Refreshing or closing the page
forgets the token, and there is intentionally no recovery flow.

## Administrator access

The administrator password or verifier must never appear in the frontend bundle
or repository. It is deployed as a Worker secret. Successful login returns a
short-lived token held only in the administrator page's memory. Login and export
operations are rate limited and audited.

## Storage model

D1 stores submission identifiers, task/schema/disclosure versions, timestamps,
sample counts, coarse capability fields, object size, checksum, private R2 key,
temporary session hash, data-use state, and deletion state. It stores no name,
email address, account, or durable participant identifier. R2 stores the
validated compressed recording and optional previews. R2 objects are private
and are streamed only after authorization.

An upload writes the object and metadata with idempotency handling. Scheduled cleanup removes abandoned objects or metadata created by partial failures.

## API sketch

```text
POST   /api/session
POST   /api/submissions
GET    /api/submissions/mine
GET    /api/submissions/:id
DELETE /api/submissions/:id
POST   /api/admin/login
POST   /api/admin/logout
GET    /api/admin/submissions
POST   /api/admin/exports
DELETE /api/admin/submissions/:id
```

## Security and privacy baseline

- Validate all payloads against the versioned schema.
- Limit request bytes, strokes, samples, task duration, and submissions per session.
- Verify Turnstile tokens on the server.
- Use same-origin requests and a restrictive content security policy.
- Reject arbitrary HTML, SVG markup, and executable uploads.
- Avoid durable device fingerprinting and unnecessary personal information.
- Document retention, deletion, disclosure, and public-corpus promotion.
- Reject any submission not tied to a known active task and presented disclosure version.
- Provide no submission endpoint to playground mode.
- Never automatically publish an unreviewed submission.

## Collection boundary

Known-task input is collected only after the active training/testing disclosure
is shown. Real signatures and personal information are
prohibited. Playground input is memory-only and cannot enter the submission
path. `gate.task-collection-readiness` version `0.2.0` and
`submission.task-training-testing` version `0.1.0` enforce that boundary before
the Worker exists. See [Task Collection Boundary](public-capture-gate.md).

Before deployment, operators must still configure concrete private-intake and
backup retention periods, deletion behavior, incident response, administrator
access review, and processor/vendor controls. These are operational deployment
settings; they do not introduce participant identity or cookies.

## Export

The first administration UI can download individual or bounded sets of recordings. Large corpus exports should become asynchronous jobs that create a manifest and compressed bundle in R2 rather than holding one Worker request open.
