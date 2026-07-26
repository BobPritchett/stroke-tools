# Built-in Examples

This directory contains small, synthetic or maintainer-authored inputs for the
interactive lab and automated tests. It is not the curated human corpus; that
lives in the separate `stroke-fixtures` repository.

- `recordings/*.stroke.json` contains immutable source recordings.
- `cases/*.case.json` contains self-contained recordings plus reproducible
  processor, model, renderer, view, and expectation settings.

The validation script discovers files recursively by suffix, so adding a file
does not require editing a manifest. The future Vite lab will use
`import.meta.glob` over the same suffixes for build-time discovery.

Run `pnpm examples:validate` from the repository root after adding or editing an
example.
