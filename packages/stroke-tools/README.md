# `stroke-tools`

Planned unscoped npm package for capturing, processing, editing, and rendering variable-width strokes.

## Implemented entry points

- `stroke-tools`: the current environment-neutral data API.
- `stroke-tools/data`: recording and lab-case types, schemas, validation,
  canonical serialization, and migration hooks.
- `stroke-tools/schemas/recording.schema.json`: generated recording JSON Schema.
- `stroke-tools/schemas/lab-case.schema.json`: generated lab-case JSON Schema.

## Planned entry points

- `stroke-tools/input`: browser Pointer Events capture and derived input signals.
- `stroke-tools/render`: shared numerical rendering interfaces and utilities.
- `stroke-tools/render/dbsc`: disk B-spline rendering.
- `stroke-tools/render/profile`: centerline and width-profile rendering.
- `stroke-tools/render/nib`: oriented and asymmetric nib rendering.
- `stroke-tools/react`: optional React hooks and components.

The package remains private and unpublished until it has a meaningful, tested minimum API. The name is selected but cannot be reserved in npm without publication.

From the repository root, run `pnpm check`, `pnpm test`, and
`pnpm examples:validate`. The build emits ESM and standalone JSON Schemas to
`dist/`; CommonJS is intentionally not emitted during the initial phase.
