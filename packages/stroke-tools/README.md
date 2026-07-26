# `stroke-tools`

Planned unscoped npm package for capturing, processing, editing, and rendering variable-width strokes.

## Planned entry points

- `stroke-tools`: small environment-neutral common API.
- `stroke-tools/data`: document types, schemas, validation, serialization, and migrations.
- `stroke-tools/input`: browser Pointer Events capture and derived input signals.
- `stroke-tools/render`: shared numerical rendering interfaces and utilities.
- `stroke-tools/render/dbsc`: disk B-spline rendering.
- `stroke-tools/render/profile`: centerline and width-profile rendering.
- `stroke-tools/render/nib`: oriented and asymmetric nib rendering.
- `stroke-tools/react`: optional React hooks and components.

The package remains private and unpublished until it has a meaningful, tested minimum API. The name is selected but cannot be reserved in npm without publication.
