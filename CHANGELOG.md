# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Features built first in the local app (`josueportillo/cortex-reports`) end each line with the
upstream commit they came from, for example `(upstream c333175)`.

## [Unreleased]

### Added

- Docker Compose deployment in `deploy/compose/`: the app on loopback by default, a nightly
  backup service (SQLite through its backup API, PostgreSQL through `pg_dump`, with
  retention), and `https` (Caddy with automatic certificates) and `postgres` profiles. The
  `deploy-lint` workflow now validates the Caddyfile, shellchecks the backup script, and starts
  the whole stack and checks a backup archive on every pull request that touches `deploy/`.
- Helm chart `cortex-coverage` in `deploy/helm/`: Deployment (non-root, read-only root, no
  capabilities), Service, optional Ingress and HorizontalPodAutoscaler, PodDisruptionBudget,
  NetworkPolicy, optional PVC for a single SQLite pod, database URL and master key from
  Secrets by name, and a `helm test`. `deploy/k8s/` holds the chart rendered with its defaults
  for `kubectl apply -k`. `deploy-lint` lints the chart with kubeconform, fails when
  `deploy/k8s/` is stale, and installs both into a kind cluster on every pull request.
- Terraform in `deploy/terraform/`: an `aws-ecs` module (new VPC, ECS on Fargate behind an
  ALB with HTTPS, RDS PostgreSQL 17, Secrets Manager, CPU autoscaling) and a `kubernetes-helm`
  module that installs the chart with its Secrets on any cluster, with `aws-ecs` and `aws-eks`
  examples, then `azure-container-apps` (Container Apps in a VNet with private PostgreSQL
  Flexible Server) and `gcp-cloud-run` (Cloud Run with direct VPC egress, private Cloud SQL
  PostgreSQL 17 and Secret Manager) modules and examples. `deploy-lint` checks `terraform fmt`
  and `terraform validate` on each example.
- The image creates `/data` for the app's user, ready for a volume.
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
