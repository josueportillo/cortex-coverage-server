# Docker Compose

One host, one command. The stack runs the app, a nightly backup job, and optionally Caddy for
HTTPS and PostgreSQL.

| Service    | Runs                 | What it does                                                                  |
| ---------- | -------------------- | ----------------------------------------------------------------------------- |
| `app`      | always               | The server edition image, on `127.0.0.1:8080` by default, data in `/data`     |
| `backup`   | always               | One archive a night of `/data` (SQLite through its backup API) and PostgreSQL |
| `caddy`    | `--profile https`    | HTTPS on ports 80 and 443 with automatic certificates for `CCA_DOMAIN`        |
| `postgres` | `--profile postgres` | PostgreSQL 17, reachable only on the Compose network                          |

Without the `postgres` profile the app keeps its SQLite database and its master key in `/data`,
and the nightly backup holds both. With it, also set `CCA_DATABASE_URL` and `CCA_MASTER_KEY` in
`.env` (see `.env.example`), and keep a copy of the master key apart from the backups.

## Start

Requires Docker Engine 24 or later with the Compose plugin.

```sh
cd deploy/compose
cp .env.example .env            # edit it; keep it readable by you only (chmod 600 .env)
docker compose up -d --build    # builds the image from this checkout
docker compose ps               # app should be "healthy"
```

To reach it from other machines, either set `CCA_BIND=0.0.0.0` (plain HTTP) or use the `https`
profile.

### First start: the setup code

The first time you open the app (http://127.0.0.1:8080), it sends you to **Set up this server**,
which asks for a setup code. The code proves you run the server, so nobody else who reaches the
page can make themselves admin first. The app prints it in its log:

```sh
docker compose logs app | grep -i "first start"            # Linux, macOS
docker compose logs app | findstr /i "first start"         # Windows (PowerShell or cmd)
```

The line looks like this:

```
First start: open http://<this server>:8080/setup and enter the setup code ABC123-DEF456-789ABC
```

On the setup page, enter:

1. The setup code (not case-sensitive).
2. Your name, email and a password of at least 12 characters. This is the first admin account.
3. The API key of at least one provider: Anthropic, OpenAI, Google Gemini or DeepSeek. Each key is
   checked with the provider before it is saved, and stored encrypted. Keys set in `.env`
   (`ANTHROPIC_API_KEY` and so on) show as set already.

After setup the code stops working and the app opens. Admins add people, change keys and pick
the default model under **Settings** in the app's header.

- **A new code at every start.** Until setup is done, each start of the app prints a new code,
  and any of them works.
- **Your own code.** To skip the log, set `CCA_SETUP_CODE` in `.env` and run
  `docker compose up -d`. Treat it like a password.
- **Forgot the admin password?** Another admin can set a new one under **Settings**. If you are
  the only admin, ask for help in the repository's issues: there is no reset from the command
  line yet.

### HTTPS

Point a DNS name at the host, open ports 80 and 443, then:

```sh
# in .env: CCA_DOMAIN=cortex.example.com
docker compose --profile https up -d
```

Caddy gets and renews a Let's Encrypt certificate on its own. With `CCA_DOMAIN=localhost` it
uses its own local CA instead, which is handy for a test run (`curl -k https://localhost/healthz`).
Keep `CCA_BIND=127.0.0.1` so the app is only reachable through Caddy.

### PostgreSQL

```sh
# in .env:
#   CCA_POSTGRES_PASSWORD=   output of: openssl rand -hex 24
#   CCA_DATABASE_URL=...     uncomment the line in .env.example
#   CCA_MASTER_KEY=          output of: openssl rand -base64 32 (keep a copy apart from the backups)
docker compose --profile postgres up -d
```

Use the same `--profile` flags on every later `docker compose` command (or set
`COMPOSE_PROFILES=https,postgres` in `.env`).

## Backups

The `backup` service writes `cortex-coverage-<UTC time>.tar.gz` every night at `CCA_BACKUP_AT`
(in `CCA_TZ`) and deletes archives older than `CCA_BACKUP_KEEP_DAYS`. Each archive holds:

- `data/`: the files in `/data`, with every SQLite database copied through the SQLite backup
  API, so the copy is consistent while the app writes;
- `postgres.dump`: `pg_dump -Fc` of the database, when the `postgres` profile is on.

Archives go to the `backups` Docker volume. To keep them on the host, set `CCA_BACKUP_DIR` to a
folder owned by uid 1000 (`sudo install -d -o 1000 -g 1000 /srv/cortex-coverage/backups`).

```sh
docker compose run --rm backup once                       # a backup now
docker compose cp backup:/backups ./backups-copy          # copy the archives out of the volume
```

### Restore

```sh
docker compose stop app
docker compose run --rm --entrypoint sh -v "$PWD/<archive>.tar.gz:/r.tgz:ro" backup -c \
  'mkdir /tmp/r && tar -xzf /r.tgz -C /tmp/r && cp -a /tmp/r/data/. /data/'
# with PostgreSQL:
tar -xzf <archive>.tar.gz ./postgres.dump
docker compose exec -T postgres sh -c 'pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < postgres.dump
docker compose start app
```

## Upgrade

```sh
git pull
docker compose up -d --build
```

To run a published release instead of building, set `CCA_VERSION` to its version without the `v` (for example `0.1.0`) and
`CCA_PULL_POLICY=always` in `.env`, then `docker compose pull && docker compose up -d`.

## Settings

| Variable                | Default                                        | Meaning                                                      |
| ----------------------- | ---------------------------------------------- | ------------------------------------------------------------ |
| `CCA_IMAGE`             | `ghcr.io/josueportillo/cortex-coverage-server` | Image name                                                   |
| `CCA_VERSION`           | `latest`                                       | Image tag: `latest` is the local build; releases are `X.Y.Z` |
| `CCA_PULL_POLICY`       | `missing`                                      | `missing` builds when the image is not there; `always`       |
| `CCA_BIND`              | `127.0.0.1`                                    | Host address the app is published on                         |
| `CCA_HTTP_PORT`         | `8080`                                         | Host port the app is published on                            |
| `CCA_LOG_LEVEL`         | `info`                                         | App log level                                                |
| `CCA_DOMAIN`            | `localhost`                                    | Public name for the `https` profile                          |
| `CCA_PUBLIC_URL`        | (empty)                                        | The address people open                                      |
| `CCA_SETUP_CODE`        | (random, in the app's log)                     | First-run setup code                                         |
| `*_API_KEY`             | (empty)                                        | Provider keys; can also be entered in the app                |
| `CCA_DATABASE_URL`      | (empty: SQLite)                                | Set with the `postgres` profile                              |
| `CCA_MASTER_KEY`        | (empty: a file in `/data`)                     | Required with the `postgres` profile                         |
| `CCA_POSTGRES_DB`       | `cortex_coverage`                              | Database name                                                |
| `CCA_POSTGRES_USER`     | `cortex_coverage`                              | Database user                                                |
| `CCA_POSTGRES_PASSWORD` | (empty)                                        | Required with the `postgres` profile                         |
| `CCA_BACKUP_AT`         | `02:00`                                        | Nightly backup time, `HH:MM`                                 |
| `CCA_TZ`                | `UTC`                                          | Time zone for `CCA_BACKUP_AT`                                |
| `CCA_BACKUP_KEEP_DAYS`  | `14`                                           | Days to keep archives                                        |
| `CCA_BACKUP_DIR`        | `backups` (a Docker volume)                    | Where archives go: a volume name or a host folder            |

## Local models

Models you run yourself behind an OpenAI-compatible API (Ollama, LM Studio, vLLM, llama.cpp
server, LocalAI...) are added at first-run setup (`/setup`, _Local models_) or later by an admin
in Settings (_Local models_). Each one shows up in the model list next to the provider
models. A local model alone is enough to finish setup.

The app container makes the calls, so `localhost` in the address means the container itself. For a
model server on the Docker host use `host.docker.internal` (this file maps it on Linux too):

| Server           | Address from the container             |
| ---------------- | -------------------------------------- |
| Ollama           | `http://host.docker.internal:11434/v1` |
| LM Studio        | `http://host.docker.internal:1234/v1`  |
| vLLM             | `http://host.docker.internal:8000/v1`  |
| llama.cpp server | `http://host.docker.internal:8080/v1`  |

The model server must listen on an address the container can reach, not only 127.0.0.1: for Ollama
set `OLLAMA_HOST=0.0.0.0` (on Windows and macOS with Docker Desktop, the default works). A model
server in another Compose service is reached by its service name, for example `http://ollama:11434/v1`.

## Hardening in place

The app runs as a non-root user on a read-only root filesystem with every Linux capability
dropped and `no-new-privileges`; Caddy keeps only `NET_BIND_SERVICE`. PostgreSQL is not
published on the host. Logs rotate at 10 MB, three files per service.

PDF export runs Chromium inside the app container, under the same limits. Chromium's own sandbox
needs privileges the container does not grant, so it runs without it; instead each export gets a
fresh browser with JavaScript off and every network and file request refused. Exports write only
to `/tmp` (a tmpfs), so the read-only root filesystem stays as it is.
