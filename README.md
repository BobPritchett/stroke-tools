# Stroke Tools

TypeScript tools for capturing, processing, editing, and rendering variable-width strokes.

The project is organized around one durable rule: raw pointer input is preserved as immutable source data, while normalization, pressure inference, curve fitting, editing, and rendering are versioned derivations that can be reproduced later.

## Planned npm package

The code will eventually be published as one unscoped package, `stroke-tools`. Internal modules remain independently importable through subpath exports:

```ts
import type { StrokeDocument } from "stroke-tools/data";
import { capturePointerStrokes } from "stroke-tools/input";
import { renderDBSC } from "stroke-tools/render/dbsc";
import { renderProfileStroke } from "stroke-tools/render/profile";
import { StrokePad } from "stroke-tools/react";
```

The root entry point will expose only the small, environment-neutral common API. React, browser input, and individual renderers will not be re-exported from the root.

The package is marked private until a meaningful first release is ready. npm does not reserve unscoped names without publication, so `stroke-tools` is selected but not yet reserved in the registry.

## Applications

- `apps/capture`: public, task-based collection of real pointer recordings.
- `apps/lab`: interactive comparison and test harness for stroke processors and renderers.
- `apps/docs`: documentation and examples.

Curated, redistributable recordings live in the separate `stroke-fixtures` repository. Unreviewed public submissions live in private Cloudflare storage and are not committed here.

## Documentation

- [Architecture](docs/architecture.md)
- [Stroke data model](docs/data-model.md)
- [Recording and lab-case file formats](docs/file-formats.md)
- [Browser input capture](docs/input-capture.md)
- [Rendering architecture](docs/rendering.md)
- [Variable-stroke types and techniques](docs/stroke-techniques.md)
- [Initial implementation decisions](docs/implementation-decisions.md)
- [Capture tasks](docs/capture-tasks.md)
- [Cloudflare deployment](docs/cloudflare-deployment.md)
- [Roadmap](docs/roadmap.md)
- [Architecture decisions](docs/decisions/README.md)

## Status

The initial `stroke-tools/data` implementation now provides versioned recording
and lab-case types, JSON Schemas, runtime validation, canonical serialization,
migration hooks, and validated synthetic examples. Rendering, capture, and UI
entry points remain planned. The public API is not yet stable and nothing has
been published.

## License

Code is licensed under the MIT License. Recording data has a separate policy and license in the `stroke-fixtures` repository.
