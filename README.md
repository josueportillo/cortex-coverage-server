# Cortex Coverage Assessment, server edition

Self-hosted edition of the Cortex Coverage Assessment app: it maps a customer's SIEM use cases
to Cortex XSIAM detections and suggests rules for the gaps. It runs as one container, uses
the model provider you choose (Anthropic, OpenAI, Google Gemini or DeepSeek) with API keys
entered once at first start, and deploys with Docker, Docker Compose, Kubernetes or Terraform
on AWS, Azure and GCP.

> **Status: M0 (scaffold).** The server serves the browser app and answers health checks;
> the API behind it (providers, setup, accounts, reports) arrives in M1. See the
> [plan](https://claude.ai/artifact/J2p6Wkdr3TztkhhyxX6fTQ) for the milestones.

## How it relates to `cortex-reports`

Features are built and tried first in the local app,
[`josueportillo/cortex-reports`](https://github.com/josueportillo/cortex-reports), which runs on
one computer through Claude Code. This repo reuses that app's browser code unchanged and
replaces the server behind it.

| Folder                         | Holds                                                                                              |
| ------------------------------ | -------------------------------------------------------------------------------------------------- |
| `web/`                         | Byte-for-byte copy of `cortex-reports/webapp`. Never edit it here: change it upstream, then sync.  |
| `server/`                      | TypeScript server (Fastify): the `/api` contract, providers, accounts, storage.                    |
| `server/public/server-shim.js` | Served in place of `web/local-claude.js`, so the page talks to this server instead of Claude Code. |
| `scripts/sync-upstream.mjs`    | Copies `webapp/` from `cortex-reports` and drafts changelog lines.                                 |
| `deploy/`                      | Compose, Helm chart, Kubernetes manifests and Terraform (filled in M2 to M4).                      |
| `UPSTREAM`                     | The `cortex-reports` commit `web/` was last synced from.                                           |
| `CHANGELOG.md`                 | Every release; ported features name their upstream commit.                                         |

### Porting a feature from the local app

1. Merge the feature in `cortex-reports`.
2. Sync on a branch here:

   ```sh
   git switch -c port/<feature>
   node scripts/sync-upstream.mjs --source ../cortex-reports --ref main --check   # what changed
   node scripts/sync-upstream.mjs --source ../cortex-reports --ref main           # copy + draft changelog
   ```

3. Commits marked `[server work needed]` changed `local/server.mjs` or `docs/API.md`
   upstream: implement the same endpoint change in `server/`.
4. Sort the drafted lines under `## [Unreleased]` into Added / Changed / Fixed.
5. Open a pull request titled `Port: <feature>`. After merge, tag a release.

Commits whose message contains `local-only` are skipped, for features that only make sense on
the local Claude Code app.

## Run it (M0)

Requires Node 22 or later.

```sh
npm ci
npm run dev          # http://localhost:8080
npm test
```

Or with Docker:

```sh
docker build -t cortex-coverage-server .
docker run --rm -p 8080:8080 cortex-coverage-server
```

Or with Docker Compose, with HTTPS, PostgreSQL and nightly backups as options: see
[deploy/compose](deploy/compose/README.md).

## Configuration

| Variable         | Default          | Meaning                                                        |
| ---------------- | ---------------- | -------------------------------------------------------------- |
| `CCA_HOST`       | `0.0.0.0`        | Address to listen on                                           |
| `CCA_PORT`       | `8080`           | Port to listen on                                              |
| `CCA_LOG_LEVEL`  | `info`           | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent` |
| `CCA_WEB_DIR`    | `web/`           | Folder with the browser app                                    |
| `CCA_PUBLIC_DIR` | `server/public/` | Folder with the server shim                                    |

Provider keys, the database and the master key arrive in M1.

## Releases

Tags `vX.Y.Z` follow Semantic Versioning. New or ported features bump the minor version, fixes
the patch version. Images are published to `ghcr.io/josueportillo/cortex-coverage-server`.
