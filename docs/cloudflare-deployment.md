# Cloudflare Deployment

## Proposed services

- Cloudflare Worker with Static Assets for the React capture and administration UI.
- Worker API routes for sessions, upload, listing, download, and deletion.
- D1 for searchable submission metadata and authorization records.
- A private R2 bucket for compressed recording documents and generated previews.
- Turnstile for public submission and administrator login abuse protection.
- Worker secrets for credential verification and session signing.

## Anonymous participant sessions

The Worker creates a cryptographically random session token and sends it in a `Secure`, `HttpOnly`, `SameSite=Strict` cookie. D1 stores only a hash. Submissions reference that session hash, allowing participants to list and delete their own submissions while the browser session remains available.

There is intentionally no recovery after the cookie is lost. This removes account and password-reset handling.

## Administrator access

The administrator password or verifier must never appear in the frontend bundle or repository. It is deployed as a Worker secret. Successful login creates a short-lived, signed, secure cookie. Login and export operations are rate limited and audited.

## Storage model

D1 stores identifiers, task and schema versions, timestamps, sample counts, coarse environment fields, object size, checksum, R2 key, ownership hash, consent state, and deletion state. R2 stores the validated compressed recording and optional previews. R2 objects are private and are streamed only after authorization.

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
- Document retention, deletion, consent, and public-corpus promotion.
- Never automatically publish an unreviewed submission.

## Export

The first administration UI can download individual or bounded sets of recordings. Large corpus exports should become asynchronous jobs that create a manifest and compressed bundle in R2 rather than holding one Worker request open.
