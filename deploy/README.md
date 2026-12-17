# Deployment

Every option runs the same image; they differ only in where the database, the master key and
TLS come from. Contents, by milestone:

| Folder       | Milestone | Contents                                                                                                                                                                                                   |
| ------------ | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compose/`   | Ready     | `compose.yaml` with SQLite by default, a `postgres` profile, Caddy for HTTPS, nightly backups: see [compose/README.md](compose/README.md)                                                                  |
| `helm/`      | Ready     | Helm chart `cortex-coverage`: Deployment, Service, Ingress, PDB, HPA, NetworkPolicy, external PostgreSQL and Secrets by name: see [helm/cortex-coverage/README.md](helm/cortex-coverage/README.md)         |
| `k8s/`       | Ready     | Plain manifests rendered from the chart, applied with `kubectl apply -k`: see [k8s/README.md](k8s/README.md)                                                                                               |
| `terraform/` | AWS ready | AWS: ECS on Fargate with RDS, Secrets Manager and an ALB, and the Helm chart on an existing EKS cluster: see [terraform/README.md](terraform/README.md). Azure (Container Apps) and GCP (Cloud Run) follow |

The image can also run on its own: see the top-level README.
