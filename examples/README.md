# Built-in Examples

This directory contains small, synthetic or maintainer-authored inputs for the
interactive lab and automated tests. It is not the curated human corpus; that
lives in the separate `stroke-fixtures` repository.

- `recordings/*.stroke.json` contains immutable source recordings.
- `cases/*.case.json` contains self-contained recordings plus reproducible
  processor, model, renderer, view, and expectation settings.

The validation script discovers files recursively by suffix, so adding a file
does not require editing a manifest. The Vite lab uses `import.meta.glob` over
the same suffixes for build-time discovery.

Run `pnpm examples:validate` from the repository root after adding or editing an
example.

## Local human recordings

Real signatures and other potentially identifying human recordings must not be
committed here.
`examples/local/` is git-ignored but is still discovered by the local lab.
Built-in validation excludes it so private, older-schema files cannot make a
clean checkout nondeterministic. Validate local files explicitly with
`pnpm examples:validate -- --include-local`. MOBISIG CSV files can be converted
there with:

```sh
pnpm mobisig:convert <signature.csv> [more-signatures.csv ...]
```

The converter omits source identity, records a SHA-256 checksum and conversion
assumptions, and retains all thirteen MOBISIG source channels in a derivation.
It also emits a versioned pressure signal by clamping the device values to
`[0, 1]`; the exact source values remain available alongside it.
The source website does not state a redistribution license, so generated files
remain local unless a separate review establishes publication rights and
consent compatibility.

The SIGGRAPH 2021 Tracing Versus Freehand dataset can be sampled into the same
local directory with:

```sh
pnpm tracing-freehand:convert <drawings.json> [count]
```

The default selects five drawings at evenly spaced complexity quantiles with
distinct prompts where possible. Participant identifiers are omitted, absolute
timestamps are retained in provenance, and the source's CC BY-NC-SA 4.0
academic-research restriction is recorded on every converted document.
