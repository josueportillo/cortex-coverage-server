# Cortex Coverage Assessment, server edition

Self-hosted edition of the Cortex Coverage Assessment app: it maps a customer's SIEM use cases
to Cortex XSIAM detections and suggests rules for the gaps. It runs as one container, uses
the model provider you choose (Anthropic, OpenAI, Google Gemini or DeepSeek) with API keys
entered once at first start, and deploys with Docker, Docker Compose, Kubernetes or Terraform
on AWS, Azure and GCP.

> **Status: M1 (server core).** Setup, sign-in, the four providers, report storage on SQLite or
> PostgreSQL and the Cortex docs lookups work. PDF export from the server arrives in M2 (the
> browser's Print to PDF works meanwhile). See the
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
| `deploy/`                      | Compose, Helm chart, Kubernetes manifests and Terraform.                                           |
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

## Run it

Requires Node 22 or later, or Docker.

```sh
docker build -t cortex-coverage-server .
docker run -d --name cca -p 8080:8080 -v cca-data:/data -e ANTHROPIC_API_KEY=sk-ant-... cortex-coverage-server
docker logs cca      # shows the setup code
```

Open `http://localhost:8080`. On first start the app sends you to **Setup**: enter the setup code
from the log, create the first admin account, and add the API key of at least one provider (or
pass keys as variables, as above). Admins add people, change keys and pick the default model under
**Settings** in the app's header.

Or with Docker Compose, with HTTPS, PostgreSQL and nightly backups as options: see
[deploy/compose](deploy/compose/README.md).

For development:

```sh
npm ci
CCA_DATA_DIR=./data npm run dev    # http://localhost:8080
npm test
```

## How it works

- **Accounts.** Local accounts (email and password, Argon2id). Two roles: _admin_ (settings and
  people) and _analyst_ (runs assessments). Sessions are HttpOnly cookies; 10 failed sign-ins in 15
  minutes lock that address or email for the rest of the window.
- **Providers.** Anthropic, OpenAI, Google Gemini and DeepSeek, through their official SDKs. A key
  is checked by listing the provider's models before it is saved; the model picker shows only the
  catalog models (`server/src/catalog.ts`) that the key can use, plus model IDs an admin adds. The
  page's effort setting maps to each vendor's reasoning setting. There is no automatic switching
  between providers. Claude Sonnet 5.5 and Opus 5.5 use Anthropic's server-side refusal fallback.
- **Model calls are jobs.** The page starts a call and polls it, so calls that take minutes never
  hold a request open through proxies. Jobs are stored in the database (prompt and reply kept 7
  days), so any instance can answer a poll; stopping a run cancels its calls.
- **Secrets.** Keys entered in the app are encrypted (AES-256-GCM) with the master key, which is
  never stored in the database: `CCA_MASTER_KEY`, or on a single instance a `master.key` file the
  server creates in the data folder. Back it up with the database. Keys set as variables are never
  stored and cannot be changed in the app.
- **Storage.** SQLite in the data folder, or PostgreSQL with `CCA_DATABASE_URL` (required for more
  than one instance). Tables are created and migrated on start.
- **The page.** `web/` is served as it is, except: `index.html` gets the signed-in person and a
  model picker for this server, `local-claude.js` is answered with `server/public/server-shim.js`,
  and two one-line hooks in `app.js` (`APP_PATCHES` in `server/src/app.ts`, checked by a test
  after every sync) let the shim name the models and the errors that stop a run.

## Configuration

| Variable              | Default                                                 | Meaning                                                                       |
| --------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `CCA_HOST`            | `0.0.0.0`                                               | Address to listen on                                                          |
| `CCA_PORT`            | `8080`                                                  | Port to listen on                                                             |
| `CCA_LOG_LEVEL`       | `info`                                                  | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`                |
| `CCA_DATA_DIR`        | `/data`                                                 | SQLite database and generated master key                                      |
| `CCA_DATABASE_URL`    | (SQLite)                                                | `postgres://user:pass@host:5432/db` to use PostgreSQL                         |
| `CCA_MASTER_KEY`      | (generated file)                                        | 32 bytes, base64 or hex (`openssl rand -base64 32`). Required with PostgreSQL |
| `CCA_PUBLIC_URL`      |                                                         | The address people open, e.g. `https://coverage.example.com`                  |
| `CCA_SETUP_CODE`      | (random, in the log)                                    | Fixed setup code for automated installs                                       |
| `CCA_TRUST_PROXY`     | `loopback,linklocal,uniquelocal`                        | Proxies whose `X-Forwarded-*` headers are trusted                             |
| `ANTHROPIC_API_KEY`   |                                                         | Provider keys. A key set here wins over one entered in the app                |
| `OPENAI_API_KEY`      |                                                         |                                                                               |
| `GEMINI_API_KEY`      |                                                         |                                                                               |
| `DEEPSEEK_API_KEY`    |                                                         |                                                                               |
| `CCA_*_BASE_URL`      |                                                         | `CCA_ANTHROPIC_BASE_URL` and so on: send a provider's calls to a gateway      |
| `CCA_CONCURRENCY`     | `4`                                                     | Model calls at once, per provider, per instance                               |
| `CCA_MODEL_TIMEOUT_S` | `900`                                                   | Longest one model call may take                                               |
| `CCA_DOCS_MCP_URL`    | `https://cortex-docs.paloaltonetworks.com/~gitbook/mcp` | Cortex documentation MCP server                                               |
| `CCA_WEB_DIR`         | `web/`                                                  | Folder with the browser app                                                   |
| `CCA_PUBLIC_DIR`      | `server/public/`                                        | Folder with the shim, sign-in and settings pages                              |

Behind a corporate proxy, set `HTTPS_PROXY` and `NODE_USE_ENV_PROXY=1` so the provider and docs
calls use it.

## Releases

Tags `vX.Y.Z` follow Semantic Versioning. New or ported features bump the minor version, fixes
the patch version. Images are published to `ghcr.io/josueportillo/cortex-coverage-server`.
