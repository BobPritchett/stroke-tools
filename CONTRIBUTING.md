# Contributing

This repository is in its architecture and TypeScript-port phase.

## Principles

1. Preserve raw input; processors create new derived data.
2. Keep geometry packages deterministic and independent of the DOM.
3. Record algorithm names, versions, and options with derived artifacts.
4. Test numerical geometry as well as rendered appearance.
5. Avoid collecting identifying data that is not required for stroke research.

## Development workflow

Use Node.js 22 or newer and pnpm. Changes should include relevant unit tests, fixture tests, documentation, and a changeset once package publication begins.

Do not commit public submissions, real signatures, secrets, `.dev.vars`, or production exports to this repository.
