# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Features built first in the local app (`josueportillo/cortex-reports`) end each line with the
upstream commit they came from, for example `(upstream c333175)`.

## [Unreleased]

### Added

- PDF export on the server: _Download PDF_ on the infographic and expanded reports now downloads
  a real PDF file, printed by a headless Chromium on the server, instead of opening the print
  window. The container image ships Debian's Chromium and fonts; elsewhere the server uses
  `CCA_BROWSER` or the Chrome, Chromium or Edge it finds. Each export runs in a fresh browser with
  JavaScript off and every network and file request refused, two at a time per server.
  `/readyz` reports whether PDF export is available.

- Local models: any number of models behind an OpenAI-compatible API (Ollama, LM Studio, vLLM,
  llama.cpp server, LocalAI...), added at first-run setup or later by an admin in a new
  Local models section of the Settings page, and offered in the model picker next to the
  provider models. A local model alone is enough to finish setup. The server checks the endpoint's
  `/models` (adding a missing `/v1`), keeps an optional API key per model encrypted, runs calls with
  each model's own concurrency, asks again without JSON mode when a server refuses it, and drops
  `<think>` blocks. Compose maps `host.docker.internal` so the app can reach a model on the Docker
  host (upstream 95d1b4a).

- Server core (M1): first-run setup with a setup code from the log, local accounts with admin
  and analyst roles, and a Settings page for keys, models, people and recent activity.
- Model providers: Anthropic (Claude Sonnet 5.5, Opus 5.5, Haiku 5.5), OpenAI (GPT-6.2 Sol,
  GPT-6.3 Astra, GPT-6 Luna), Google Gemini (Gemini 4 Neon, Carbon, Hydrogen) and DeepSeek
  (Flash, V4 Pro). Keys are checked with the provider and stored encrypted; the picker shows the
  models each key can use, and admins can add other model IDs.
- Model calls run as jobs the page polls; stopping a run cancels them on the server.
- Reports, settings and accounts stored in SQLite, or PostgreSQL with `CCA_DATABASE_URL`.
- Cortex documentation lookups go through the server, cached for 6 hours for everyone.
- The Markdown copy of each report is stored on the server with the report.
- Expanded report: the full use case list with every verdict, gap and suggestion, and the
  complete gap closure plan, in English or Spanish (upstream 91cb9a1).
- Word (.docx) report export, built in the browser from the saved results (upstream 5abfc7c).
- Markdown report that shows the corrected XQL wherever an XQL validation changed a draft,
  with download and copy (upstream a6e8a66).
- Presentation: each suggestion in the closure plan describes how it closes the gap
  (upstream 3ed911e).
- Interactive presentation of the results: a 16:9 slideshow with three.js 3D charts
  (coverage donut, MITRE tactic columns) and drill-down panels on every chart, card and
  row, opened in a pop-up, in a new tab, or fullscreen in presentation mode; three.js
  0.187.0 is vendored under `web/vendor/three/`. *Download as HTML* saves a standalone copy
  that opens offline (upstream 6107d18, 6222d5b).
- Docker Compose deployment in `deploy/compose/`: the app on loopback by default, a nightly
  backup service (SQLite through its backup API, PostgreSQL through `pg_dump`, with
  retention), and `https` (Caddy with automatic certificates) and `postgres` profiles. The
  `deploy-lint` workflow now validates the Caddyfile, shellchecks the backup script, and starts
  the whole stack and checks a backup archive on every pull request that touches `deploy/`.
- Helm chart `cortex-coverage` in `deploy/helm/`: Deployment (non-root, read-only root, no
  capabilities), Service, optional Ingress and HorizontalPodAutoscaler, PodDisruptionBudget,
  NetworkPolicy, database URL and master key from Secrets by name (without a database Secret,
  one pod keeps SQLite on a PVC), and a `helm test`. `deploy/k8s/` holds the chart rendered with its defaults
  for `kubectl apply -k`. `deploy-lint` lints the chart with kubeconform, fails when
  `deploy/k8s/` is stale, and installs both into a kind cluster on every pull request.
- Terraform in `deploy/terraform/`: an `aws-ecs` module (new VPC, ECS on Fargate behind an
  ALB with HTTPS, RDS PostgreSQL 17, Secrets Manager, CPU autoscaling) and a `kubernetes-helm`
  module that installs the chart with its Secrets on any cluster, with `aws-ecs` and `aws-eks`
  examples, then `azure-container-apps` (Container Apps in a VNet with private PostgreSQL
  Flexible Server) and `gcp-cloud-run` (Cloud Run with direct VPC egress, private Cloud SQL
  PostgreSQL 17 and Secret Manager) modules and examples. `deploy-lint` checks `terraform fmt`
  and `terraform validate` on each example.
- Same-site check on API writes compares hosts only, so the app works behind TLS proxies it
  is not told about, such as Cloud Run and Container Apps ingress.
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
