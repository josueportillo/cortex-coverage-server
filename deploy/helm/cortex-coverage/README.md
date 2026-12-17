# Helm chart: cortex-coverage

Runs the server edition on Kubernetes 1.27 or later: a Deployment of stateless pods behind a
Service, with optional Ingress, a PodDisruptionBudget, an optional HorizontalPodAutoscaler and
a NetworkPolicy. The database and the master key come from Secrets you create; the chart never
holds secret values.

Two ways to run it:

- **PostgreSQL** (several pods, autoscaling): name a database Secret and a master key Secret.
- **SQLite** (no database Secret): one pod keeps the database and its master key on a
  PersistentVolumeClaim. Back the volume up.

On first start, open the app and finish **Setup** with the code from the pod's log
(`kubectl logs deploy/<release> | grep -i setup`), or set `CCA_SETUP_CODE` through `extraEnv`.
Provider keys can be entered there, or passed as `ANTHROPIC_API_KEY` and so on through
`extraEnvFrom` from a Secret.

## Install

No release image is published yet (the first one comes with tag `v0.1.0`). Until then, build the
image and push it to a registry your cluster can pull from, then set `image.repository` and
`image.tag`.

```sh
kubectl create namespace cortex-coverage

# The PostgreSQL URL and the master key (or create them with your secrets tooling)
kubectl -n cortex-coverage create secret generic cortex-coverage-db \
  --from-literal=url='postgres://cca:<password>@<host>:5432/cortex_coverage?sslmode=verify-full'
kubectl -n cortex-coverage create secret generic cortex-coverage-master-key \
  --from-literal=master-key="$(openssl rand -base64 32)"

helm upgrade --install cca deploy/helm/cortex-coverage -n cortex-coverage \
  --set database.existingSecret=cortex-coverage-db \
  --set masterKey.existingSecret=cortex-coverage-master-key \
  --set ingress.enabled=true --set ingress.className=nginx \
  --set 'ingress.hosts[0].host=cortex.example.com' \
  --set 'ingress.hosts[0].paths[0].path=/' --set 'ingress.hosts[0].paths[0].pathType=Prefix'

helm test cca -n cortex-coverage
```

For HTTPS, add your cert-manager issuer to `ingress.annotations` and fill `ingress.tls`.

## Values

| Key                                       | Default                                        | Meaning                                                                         |
| ----------------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| `replicaCount`                            | `2`                                            | Pods, when autoscaling is off                                                   |
| `image.repository`                        | `ghcr.io/josueportillo/cortex-coverage-server` | Image                                                                           |
| `image.tag`                               | the chart's `appVersion`                       | Release tags are `X.Y.Z`, without `v`                                           |
| `image.digest`                            | (empty)                                        | `sha256:...`, wins over the tag                                                 |
| `imagePullSecrets`                        | `[]`                                           | For a private registry                                                          |
| `logLevel`                                | `info`                                         | `CCA_LOG_LEVEL`                                                                 |
| `database.existingSecret`, `urlKey`       | (empty), `url`                                 | Secret holding the PostgreSQL URL                                               |
| `masterKey.existingSecret`, `key`         | (empty), `master-key`                          | Secret holding the master key; required with a database Secret                  |
| `extraEnv`, `extraEnvFrom`                | `[]`                                           | More environment for the app container                                          |
| `serviceAccount.*`                        | created, no token mounted                      | Add `annotations` for IRSA or Workload Identity                                 |
| `podSecurityContext`, `securityContext`   | non-root uid 1000, read-only root, no caps     | Pod and container security                                                      |
| `service.type`, `service.port`            | `ClusterIP`, `80`                              | Service                                                                         |
| `ingress.*`                               | off                                            | `className`, `annotations`, `hosts`, `tls`                                      |
| `resources`                               | 100m / 256Mi requests, 512Mi limit             | Container resources                                                             |
| `persistence.enabled`                     | `false`                                        | A PVC on `/data` with PostgreSQL too; without a database Secret it is always on |
| `persistence.existingClaim`, `size`, ...  | (empty), `5Gi`                                 | PVC settings                                                                    |
| `autoscaling.*`                           | off, 2 to 6 pods at 70% CPU                    | HorizontalPodAutoscaler                                                         |
| `podDisruptionBudget.enabled`             | `true`                                         | `maxUnavailable: 1`, only when more than one pod can run                        |
| `networkPolicy.enabled`                   | `true`                                         | Ingress on the app port; egress to DNS, 443 and 5432 only                       |
| `networkPolicy.ingressFrom`               | `[]` (anyone)                                  | Narrow to your ingress controller's namespace                                   |
| `networkPolicy.egress.*`                  | DNS, `443`, `5432`                             | Set a port to `0` to drop it; `extra` adds rules                                |
| `probes.*`                                | `/healthz` startup and liveness, `/readyz`     | Probe settings                                                                  |
| `nodeSelector`, `tolerations`, `affinity` | empty                                          | Scheduling                                                                      |
| `topologySpreadConstraints`               | spread over nodes and zones                    | When empty and more than one pod can run                                        |

## Plain manifests

`deploy/k8s/` holds this chart rendered with its defaults, for clusters without Helm. CI fails
when it goes stale; regenerate it with:

```sh
helm template cortex-coverage deploy/helm/cortex-coverage -n cortex-coverage --skip-tests \
  > deploy/k8s/cortex-coverage.yaml
```
