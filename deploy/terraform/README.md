# Terraform

Reusable modules under `modules/`, and ready-to-apply root configurations under `examples/`.

| Example                                                          | Runs the app on                                 | Database                            | Secrets                | HTTPS                                              |
| ---------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------- | ---------------------- | -------------------------------------------------- |
| [`examples/aws-ecs`](examples/aws-ecs)                           | ECS on Fargate in a new VPC, behind an ALB      | RDS PostgreSQL 17                   | Secrets Manager        | ACM certificate on the ALB                         |
| [`examples/aws-eks`](examples/aws-eks)                           | An existing EKS cluster, through the Helm chart | Any PostgreSQL URL                  | Kubernetes Secrets     | ACM, through the ALB Ingress                       |
| [`examples/azure-container-apps`](examples/azure-container-apps) | Azure Container Apps in a new VNet              | PostgreSQL Flexible Server, private | Container Apps secrets | `*.azurecontainerapps.io`, your domain bound after |
| [`examples/gcp-cloud-run`](examples/gcp-cloud-run)               | Cloud Run with direct VPC egress                | Cloud SQL PostgreSQL 17, private IP | Secret Manager         | `*.run.app`, your domain mapped after              |

The database URL and the master key are created and passed to the app (`CCA_DATABASE_URL`,
`CCA_MASTER_KEY`). After the first apply, open the app and finish **Setup** with the code from
the app's log, or set `CCA_SETUP_CODE` (and provider keys such as `ANTHROPIC_API_KEY`) through
`extra_environment`.

The database connection is encrypted, with `sslmode=no-verify`: Node does not trust the RDS
and Cloud SQL certificate authorities by default, and each database is reachable only inside
its private network.

## Before you start

- Terraform 1.6 or later, and credentials for the target cloud (AWS, `az login`, or
  `gcloud auth application-default login`).
- An image the platform can pull. No release is published yet; the first one comes with tag
  `v0.1.0` as `ghcr.io/josueportillo/cortex-coverage-server:0.1.0`. While the GHCR package is
  private, either copy the image to ECR or give ECS a Secrets Manager secret with a GitHub user
  name and a token that has `read:packages` (`registry_credentials_secret_arn`).
- For HTTPS, an ACM certificate for your domain in the same region.
- Remote state (the S3 backend block is in each example, commented out). The state holds the
  database password and the master key: never commit it, and keep the bucket encrypted.

## AWS: ECS on Fargate (`modules/aws-ecs`)

```sh
cd deploy/terraform/examples/aws-ecs
cp terraform.tfvars.example terraform.tfvars   # image, certificate_arn, ...
terraform init
terraform apply
```

Then point a CNAME (or a Route 53 alias) for your domain at `load_balancer_dns_name`.

What it creates:

- A VPC with public and private subnets in two zones (three with `availability_zone_count = 3`)
  and one NAT gateway (one per zone with `single_nat_gateway = false`).
- An Application Load Balancer: HTTP redirects to HTTPS with TLS 1.3 / 1.2, health checks on
  `/readyz`, invalid headers dropped, idle timeout 300 s for long model calls.
- ECS on Fargate (ARM64 by default): 2 tasks scaling to 6 on CPU, read-only root filesystem,
  uid 1000, private subnets only, deployment circuit breaker with rollback, logs in CloudWatch.
- RDS PostgreSQL 17: encrypted gp3 storage that grows on its own, 14 days of backups, a final
  snapshot on delete, deletion protection, Multi-AZ with `db_multi_az = true`.
- Secrets Manager secrets for the database URL and the master key, read only by ECS.
- Security groups that allow internet → ALB → app → database and nothing else in; the app
  goes out only on 443 (model providers, registry, AWS APIs) and to the database.

Every input is described in [`modules/aws-ecs/variables.tf`](modules/aws-ecs/variables.tf).
To remove everything: `terraform apply -var deletion_protection=false`, then `terraform destroy`.

## AWS: existing EKS cluster (`modules/kubernetes-helm`)

```sh
cd deploy/terraform/examples/aws-eks
cp terraform.tfvars.example terraform.tfvars   # cluster_name, hostname, certificate_arn
terraform init
terraform apply
```

Needs the [AWS Load Balancer Controller](https://kubernetes-sigs.github.io/aws-load-balancer-controller/)
in the cluster and the `aws` CLI on the machine running Terraform. The module creates the
namespace (Pod Security `restricted`), the master key and database Secrets, and installs the
chart from `deploy/helm/cortex-coverage`. It works on any cluster: configure the `kubernetes`
and `helm` providers for AKS, GKE or others and call the module the same way.

## Azure: Container Apps (`modules/azure-container-apps`)

```sh
az login
cd deploy/terraform/examples/azure-container-apps
cp terraform.tfvars.example terraform.tfvars   # subscription_id, name, image, registry login
terraform init
terraform apply
```

Creates a resource group with a VNet, a Container Apps environment (Consumption profile) on
its own subnet, the app (1 to 5 replicas scaling on HTTP load, probes on `/healthz` and
`/readyz`), PostgreSQL Flexible Server 16 on a delegated private subnet with a private DNS zone
and no public access, and Log Analytics. The database URL and the master key are Container
Apps secrets. `name` also names the PostgreSQL server, so it must be unique in Azure. The app
answers on `https://<name>.<id>.<region>.azurecontainerapps.io`; bind your own domain with
`az containerapp hostname add` and a managed certificate.

## GCP: Cloud Run (`modules/gcp-cloud-run`)

```sh
gcloud auth application-default login
cd deploy/terraform/examples/gcp-cloud-run
cp terraform.tfvars.example terraform.tfvars   # project_id, region, image
terraform init
terraform apply
```

Turns on the APIs it needs, then creates a VPC with a subnet for Cloud Run's direct VPC egress,
Cloud SQL for PostgreSQL 17 on a private IP only (SSL required, point-in-time recovery, 14
backups), Secret Manager secrets for the database URL and the master key read by a dedicated
service account, and the Cloud Run service (1 to 5 instances, 15 minute request timeout). Cloud
Run only pulls from Artifact Registry or Docker Hub: create an Artifact Registry remote
repository that proxies `ghcr.io`, or copy the image. The service is public by default
(`public = false` puts it behind IAM). Map your own domain with a global load balancer or
Cloud Run domain mapping.

## Checks

The `deploy-lint` workflow runs `terraform fmt -check` and `terraform validate` on every
example for each pull request that touches `deploy/`.
