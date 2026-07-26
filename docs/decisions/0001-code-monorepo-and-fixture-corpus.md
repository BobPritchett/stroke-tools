# ADR 0001: Code monorepo and separate fixture corpus

- Status: Accepted provisionally
- Date: 2026-07-26

## Context

Library packages, React components, test applications, and Cloudflare code share schemas and must often change atomically. Recorded input has different consent, provenance, licensing, storage, and review needs.

## Decision

Keep packages and deployable applications in `stroke-tools`. Keep curated public recordings in `stroke-fixtures`. Store unreviewed submissions only in controlled application storage.

## Consequences

Package changes can be tested together and released independently from one workspace. Corpus releases remain reviewable and redistributable without coupling large data changes to source releases. Existing predecessor repositories require a documented migration period.
