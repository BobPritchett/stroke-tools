# Stroke lab

Interactive test harness for importing recordings, applying versioned processors, comparing renderers and parameters, inspecting intermediate geometry, and reviewing visual regressions.

The first implemented dependency is `stroke-tools/data`, including self-contained
`.case.json` documents and automatically validated examples under
`../../examples`. The next lab slice will add a compact React/Vite shell, sample
selector, JSON import/export, a Canvas/SVG viewport, and raw/normalized sample
overlays. Build-time example selection will use `import.meta.glob` rather than a
hand-maintained manifest.
