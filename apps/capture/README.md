# Capture application

The Capture application is an always-ready, local-memory drawing sandbox. It
has no Start/Finish workflow, acknowledgement checkbox, account,
cookie, persistent browser storage, or upload action. Drawings disappear when
the page is refreshed or closed.

The compact toolbar selects Draw or Edit and Centerline + width profile, DBSC,
or XBSC. Draw remains immediately active; Edit manipulates derived geometry and
never rewrites captured samples. Color, base total diameter, symmetric width
variation, and (for Centerline) a visual width pattern are snapshotted when each
new stroke begins. Changing the renderer reprocesses all existing strokes from
their immutable captured samples. Changing curve conversion also resets manual
derived edits before refitting.

The current implementation includes:

- live numerical variable-width rendering during pointer movement;
- automatic per-stroke commit on `pointerup`, with no explicit Finish action;
- recursively smoothed, velocity-inferred pressure for mouse or missing measurements
  while raw pen pressure, including zero, remains unchanged;
- per-stroke color, base width, variation, and width-pattern provenance;
- perfect-freehand-style input streamlining, pressure-aware path reduction,
  velocity response, centerline curve tension, maximum controls, spline degree,
  render tolerance, base-sample, and maximum-sample controls;
- model-specific Centerline reduced points, DBSC disks/radii, and XBSC
  independent-side controls that can be dragged in Edit;
- collapsible raw/reduced-point, centerline, normal, cusp, and diagnostic
  overlays, a readable diagnostic list, and 25% fill opacity whenever a guide
  is visible; and
- global DBSC/XBSC/Centerline re-rendering over the same captured strokes.

Run locally with:

```sh
pnpm --filter @stroke-tools/capture dev
```

Vite uses `http://localhost:5174/` by default for this package.

Task collection remains a separate future deployment concern. When presented,
its visible disclosure is sufficient; no acknowledgement checkbox is required.
Matching task/disclosure metadata is still required in submitted recordings,
and sandbox recordings remain ineligible for submission. This application adds
no public `stroke-tools` package subpath. See
[task collection boundary](../../docs/public-capture-gate.md),
[capture rendering controls](../../docs/capture-rendering.md), and
[Cloudflare deployment](../../docs/cloudflare-deployment.md).
