# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Features built first in the local app (`josueportillo/cortex-reports`) end each line with the
upstream commit they came from, for example `(upstream c333175)`.

## [Unreleased]

### Added

- Expanded report: the full use case list with every verdict, gap and suggestion, and the
  complete gap closure plan, in English or Spanish (upstream 91cb9a1).
- Word (.docx) report export, built in the browser from the saved results (upstream 5abfc7c).
- Markdown report that shows the corrected XQL wherever an XQL validation changed a draft,
  with download and copy. The local app also writes a copy to disk through `/api/markdown`;
  the server edition skips that step (it runs only in local mode), so a server-side copy is
  left for M1 (upstream a6e8a66).
- Presentation: each suggestion in the closure plan describes how it closes the gap
  (upstream 3ed911e).

- Interactive presentation of the results: a 16:9 slideshow with three.js 3D charts
  (coverage donut, MITRE tactic columns) and drill-down panels on every chart, card and
  row, opened in a pop-up, in a new tab, or fullscreen in presentation mode; three.js
  0.187.0 is vendored under `web/vendor/three/`. *Download as HTML* saves a standalone copy
  that opens offline (upstream 6107d18, 6222d5b).

- Optional row filter on the Map columns step: pick a column and tick which of its values
  to assess (for example Status = Active), with value counts and a live row count; the
  filter is shown on the report header and saved in the JSON export (upstream 8051161).

- Repository scaffold (M0): TypeScript server skeleton that serves the browser app with
  `/healthz` and `/readyz`, a placeholder capability shim, and `/api` answering
  `not_implemented` until M1.
- Browser app synced from `cortex-reports` branch `claude/four-features` (upstream 8d4de4d):
  model and effort selector, DeepSeek models, XTI / TIM suggestions, XQL validation with
  raw-log field mapping, and the infographic report. These run only once the M1 server core
  provides the API behind them.
- `scripts/sync-upstream.mjs` to copy `webapp/` from `cortex-reports`, record the commit in
  `UPSTREAM`, and draft changelog lines.
- CI workflows: `ci`, `image` (smoke test, Trivy, SBOM; push and sign on tags),
  `deploy-lint`, `eval` (scaffold, no provider keys yet) and `upstream-watch`; Dependabot.
- Dockerfile for a non-root `linux/amd64` and `linux/arm64` image.

### Changed

- Reports no longer show the AI model name (upstream e2642ac).
