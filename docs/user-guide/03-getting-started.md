# Setup, sign-in and settings

## Deployment options

The server runs as one container image everywhere. Each option only changes where the database, the master key and
HTTPS come from.

![Docker Compose, Kubernetes, AWS, Azure and GCP](images/deployment-options.png)

| Option                                                                  | Guide                                                      |
| ----------------------------------------------------------------------- | ---------------------------------------------------------- |
| One container (`docker run`)                                            | [README](../../README.md#run-it)                           |
| Docker Compose (SQLite or PostgreSQL, Caddy for HTTPS, nightly backups) | [deploy/compose](../../deploy/compose/README.md)           |
| Kubernetes, Helm chart                                                  | [deploy/helm](../../deploy/helm/cortex-coverage/README.md) |
| Kubernetes, plain manifests                                             | [deploy/k8s](../../deploy/k8s/README.md)                   |
| AWS, Azure or GCP with Terraform                                        | [deploy/terraform](../../deploy/terraform/README.md)       |

Keep at least one instance always on, for model jobs and the docs refresh. Outbound traffic goes only to the enabled
providers and the Cortex docs endpoint.

## First-run setup (admin)

On first start the server prints a one-time **setup code** in its log (`docker logs`, `docker compose logs app`,
`kubectl logs` or the cloud log stream; look for "First start"). Until setup is done, every page opens the setup form.

![The first-run setup form](images/setup.png)

1. **Setup code.** From the server log. It stops anyone else on the network from claiming the install first. `CCA_SETUP_CODE` fixes it for automated installs.
2. **Your admin account.** Name, email and a password of at least 12 characters.
3. **AI providers.** The API key of at least one provider. Each key is checked with the provider before it is saved, then stored encrypted. Calls are billed to that provider account.
4. **Local models (optional).** Models you run behind an OpenAI-compatible API. A local model is enough on its own if you add no provider key. The server calls them, so the address must work from the server.
5. **Finish setup.** Setup locks itself. Later changes go through Settings.

## Sign in

Everyone signs in with the email and password an admin gave them. Ten failed sign-ins in 15 minutes lock that address
or email for the rest of the window. There is no self-service password reset: ask an admin.

![The sign-in page](images/sign-in.png)

Once signed in, the header shows who you are:

![The header when signed in](images/home-self-hosted.png)

1. **Who is signed in, Settings and Sign out.** Settings is described below.
2. **Catalog status.** Alert count and the last check against the live Cortex docs. _Check for updates_ runs the check now.
3. **New assessment.** Starts the four-step flow (next chapter).

## Settings (admin)

_Settings_ opens the server settings. Provider keys are never shown, not even to admins.

![Providers, models and local models](images/settings-self-hosted-1.png)

1. **AI providers.** Add, replace or remove each provider key. Keys set in the server's environment show as managed there and cannot be changed here.
2. **Models.** The default model for new assessments, and extra model IDs of a configured provider to offer in the picker.
3. **Local models.** Add, edit or remove local models: server address, model name, display name, optional key, calls at once and JSON mode. _Check the server_ lists the models it offers.

![People, Google Slides, password and recent activity](images/settings-self-hosted-2.png)

1. **People.** Add a person with a role: _admin_ (settings and people) or _analyst_ (runs assessments). Change a role, set a new password or remove someone.
2. **Google Slides export.** An OAuth client ID, needed only to open infographics in Google Slides. Its authorized JavaScript origin is this server's HTTPS address.
3. **Your password.** Change your own password.
4. **Recent activity.** Sign-ins, setup, key changes, people changes and report deletes. The footer shows the database and where the master key comes from.

**Back up the master key with the database.** Losing it makes stored provider keys unreadable (re-enter them);
reports are not encrypted with it, so they survive.

---

[← AI models](02-models.md) · [Contents](README.md) · [Running an assessment →](04-running-an-assessment.md)
