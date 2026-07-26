# Stroke Tools

TypeScript tools for capturing, processing, editing, and rendering variable-width strokes.

The project is organized around one durable rule: raw pointer input is preserved as immutable source data, while normalization, pressure inference, curve fitting, editing, and rendering are versioned derivations that can be reproduced later.

## Planned packages

- `@bobpritchett/stroke-data`: shared types, schemas, codecs, validation, and migrations.
- `@bobpritchett/stroke-input`: browser Pointer Events capture and input normalization.
- `@bobpritchett/stroke-render`: DBSC, centerline/width-profile, nib, SVG, Canvas, and mesh rendering.
- `@bobpritchett/react-stroke`: React hooks and drawing/signature components.

The npm scope is provisional until ownership is confirmed and the names are published.

## Applications

- `apps/capture`: public, task-based collection of real pointer recordings.
- `apps/lab`: interactive comparison and test harness for stroke processors and renderers.
- `apps/docs`: documentation and examples.

Curated, redistributable recordings live in the separate `stroke-fixtures` repository. Unreviewed public submissions live in private Cloudflare storage and are not committed here.

## Documentation

- [Architecture](docs/architecture.md)
- [Stroke data model](docs/data-model.md)
- [Browser input capture](docs/input-capture.md)
- [Rendering architecture](docs/rendering.md)
- [Capture tasks](docs/capture-tasks.md)
- [Cloudflare deployment](docs/cloudflare-deployment.md)
- [Roadmap](docs/roadmap.md)
- [Architecture decisions](docs/decisions/README.md)

## Status

Initial architecture and repository scaffold. Public APIs and package names are not yet stable.

## License

Code is licensed under the MIT License. Recording data has a separate policy and license in the `stroke-fixtures` repository.
