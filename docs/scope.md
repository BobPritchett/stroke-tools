# Initial Delivery Scope

## Primary consumer

The initial consumer is a maintainer or stroke-rendering researcher running the
lab locally. They need to load a reproducible recording, inspect the preserved
input and derived signals, run one numerical renderer, and compare its result
with a versioned case. A public capture participant and an npm consumer are
later audiences, not the audience that defines the first integrated delivery.

## First integrated geometry slice

The first integrated slice is the baseline centerline/profile path:

```text
validated recording
  -> explicit client-to-logical normalization
  -> resolved pressure and sampled centerline/profile model
  -> numerical contour result with structured diagnostics
  -> SVG adapter
  -> lab display and canonical case export
```

The slice is complete when:

- one tracked `.case.json` fixture runs through the path without mutating its
  embedded recording;
- the profile renderer and SVG adapter are DOM-free, deterministic, and exposed
  through their planned package subpaths;
- numerical tests cover a straight pressure ramp, a zero-length mark, and one
  cusp or self-intersection diagnostic with explicit tolerances;
- the lab can display the input, derived centerline/profile, numerical result,
  diagnostic codes, and SVG presentation; and
- package checks, example validation, and the relevant unit and integration
  tests pass from a clean checkout.

## Not part of this slice

The following remain project goals but are not completion requirements for the
first integrated geometry slice:

- the DBSC port and predecessor compatibility methods;
- high-fidelity live Pointer Events capture;
- Canvas, raster, mesh, or GPU presentation adapters;
- XBSC, arbitrary nib sweeps, stamped brushes, translucent-media accumulation,
  and physical-media simulation;
- the public Cloudflare capture service and corpus promotion;
- reusable React capture or editing components;
- SVG proposal syntax compatibility, WebAssembly backends, and npm publication.

The next geometry slice characterizes and ports DBSC. Work on the lab may land
ahead of these milestones, but it does not expand their completion criteria.
