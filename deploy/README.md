# Deployment

Every option runs the same image; they differ only in where the database, the master key and
TLS come from. Planned contents, by milestone:

| Folder       | Milestone | Contents                                                                                                                          |
| ------------ | --------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `compose/`   | M2        | `compose.yaml` with SQLite by default, a `postgres` profile, Caddy for HTTPS, nightly backups                                     |
| `helm/`      | M3        | Helm chart `cortex-coverage`: Deployment, Service, Ingress, PDB, HPA, NetworkPolicy, external PostgreSQL and Secrets by name      |
| `k8s/`       | M3        | Plain manifests rendered from the chart                                                                                           |
| `terraform/` | M4        | AWS first (ECS on Fargate, RDS, Secrets Manager, ALB, plus a Helm-on-EKS option), then Azure (Container Apps) and GCP (Cloud Run) |

Until then, run the image directly: see the top-level README.
