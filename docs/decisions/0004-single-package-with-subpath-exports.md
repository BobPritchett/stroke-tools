# ADR 0004: Publish one package with subpath exports

- Status: Accepted
- Date: 2026-07-26

## Context

Data contracts, input processing, renderers, and React integration have distinct architectural boundaries, but they are expected to evolve together during the project's early life. Publishing each boundary as a package would add versions, release coordination, dependency edges, and user choice without an established need.

Modern ESM bundlers can tree-shake side-effect-free modules. Package subpath exports provide a stronger boundary by allowing an application to enter only the module graph it needs.

## Decision

Publish one eventual unscoped npm package named `stroke-tools`. Provide independent public entry points for the common API, data, browser input, renderers, individual renderer implementations, and React integration.

The root entry point remains environment-neutral and does not re-export React, browser capture, or every renderer. React is an optional peer dependency used only by `stroke-tools/react`. The package remains private until a meaningful first release is ready.

## Consequences

Consumers install and version one package while importing only the features they use. The build must preserve independent entry points and side-effect-free modules; relying on a single eager barrel would undermine this decision.

The installed tarball contains all published modules even when the application bundle does not. Large data, WASM, or heavyweight optional engines therefore remain outside the default package or may justify a future split.

A new package will be introduced only when real runtime, dependency, ownership, or release-cadence requirements outweigh the cost of another package.
