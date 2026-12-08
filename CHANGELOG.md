# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Features built first in the local app (`josueportillo/cortex-reports`) end each line with the
upstream commit they came from, for example `(upstream c333175)`.

## [Unreleased]

### Added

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
