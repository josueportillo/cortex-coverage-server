# Deployment

Every option runs the same image; they differ only in where the database, the master key and
TLS come from. Contents, by milestone:

| Folder       | Milestone | Contents                                                                                                                                                                                           |
| ------------ | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose/`   | Ready     | `compose.yaml` with SQLite by default, a `postgres` profile, Caddy for HTTPS, nightly backups: see [compose/README.md](compose/README.md)                                                          |
| `helm/`      | Ready     | Helm chart `cortex-coverage`: Deployment, Service, Ingress, PDB, HPA, NetworkPolicy, external PostgreSQL and Secrets by name: see [helm/cortex-coverage/README.md](helm/cortex-coverage/README.md) |
| `k8s/`       | Ready     | Plain manifests rendered from the chart, applied with `kubectl apply -k`: see [k8s/README.md](k8s/README.md)                                                                                       |
| `terraform/` | M4        | AWS first (ECS on Fargate, RDS, Secrets Manager, ALB, plus a Helm-on-EKS option), then Azure (Container Apps) and GCP (Cloud Run)                                                                  |

Until Terraform lands, use Compose, the chart, the plain manifests, or run the image directly (see the top-level README).
