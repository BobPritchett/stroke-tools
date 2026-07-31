# Stroke Tools

TypeScript tools for capturing, processing, editing, and rendering variable-width strokes.

The project is organized around one durable rule: raw pointer input is preserved as immutable source data, while normalization, pressure inference, curve fitting, editing, and rendering are versioned derivations that can be reproduced later.

## Planned npm package

The code will eventually be published as one unscoped package, `stroke-tools`. Internal modules remain independently importable through subpath exports:

```ts
import type { StrokeDocument } from "stroke-tools/data";
import { capturePointerStrokes } from "stroke-tools/input";
import { createDbscModel, renderDbsc } from "stroke-tools/render/dbsc";
import { renderBaselineProfile } from "stroke-tools/render/profile";
import { StrokePad } from "stroke-tools/react";
```

The root entry point will expose only the small, environment-neutral common API. React, browser input, and individual renderers will not be re-exported from the root.

The package is marked private until a meaningful first release is ready. npm does not reserve unscoped names without publication, so `stroke-tools` is selected but not yet reserved in the registry.

## Applications

- `apps/capture`: public, task-based collection of real pointer recordings.
- `apps/lab`: interactive comparison and test harness for stroke processors and renderers.
- `apps/docs`: documentation and examples.

Curated, redistributable recordings live in the separate
[`stroke-fixtures`](https://github.com/BobPritchett/stroke-fixtures)
repository, which owns the corpus manifest, data-license status, privacy
policy, and review workflow. Unreviewed public submissions live in private
Cloudflare storage and are not committed here.

## Documentation

- [Architecture](docs/architecture.md)
- [Initial delivery scope](docs/scope.md)
- [Stroke data model](docs/data-model.md)
- [Recording and lab-case file formats](docs/file-formats.md)
- [Browser input capture](docs/input-capture.md)
- [Capture timing contract](docs/timing.md)
- [Rendering architecture](docs/rendering.md)
- [Segmented centerline and profile rendering](docs/profile-rendering.md)
- [DBSC compatibility characterization](docs/dbsc-compatibility.md)
- [Variable-stroke types and techniques](docs/stroke-techniques.md)
- [Initial implementation decisions](docs/implementation-decisions.md)
- [Capture tasks](docs/capture-tasks.md)
- [Capture rendering controls](docs/capture-rendering.md)
- [Task collection boundary](docs/public-capture-gate.md)
- [Cloudflare deployment](docs/cloudflare-deployment.md)
- [Roadmap](docs/roadmap.md)
- [Comparison-ready lab](docs/lab-comparison.md)
- [Architecture decisions](docs/decisions/README.md)

## Status

The package now implements versioned recording data, DOM-free normalization and
pressure resolution, the baseline centerline/profile vertical slice, and a
characterized DBSC numerical port. The local lab provides recording
import/export, preview, timeline and signal inspection, plus end-to-end baseline
pipeline inspection. Segmented centerlines, advanced width profiles, adaptive
offset rendering, Canvas contour presentation, high-fidelity Pointer Events
capture, stable surface snapshots, velocity-inferred pressure, and validated
local recording export are also implemented. The lab now supports independent
A/B processor controls, overlay and split comparison, raster-difference review,
and fixture-sized benchmark reports. Reusable UI entry points remain planned.
The public API is not yet stable and nothing has been published.

## License

Code is licensed under the MIT License. Recording data has a separate policy and license in the `stroke-fixtures` repository.
