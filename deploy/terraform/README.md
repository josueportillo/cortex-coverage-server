# Terraform

Reusable modules under `modules/`, and ready-to-apply root configurations under `examples/`.

| Example                                | Runs the app on                                 | Database           | Secrets            | HTTPS                        |
| -------------------------------------- | ----------------------------------------------- | ------------------ | ------------------ | ---------------------------- |
| [`examples/aws-ecs`](examples/aws-ecs) | ECS on Fargate in a new VPC, behind an ALB      | RDS PostgreSQL 17  | Secrets Manager    | ACM certificate on the ALB   |
| [`examples/aws-eks`](examples/aws-eks) | An existing EKS cluster, through the Helm chart | Any PostgreSQL URL | Kubernetes Secrets | ACM, through the ALB Ingress |

Azure (Container Apps) and GCP (Cloud Run) follow.

The database URL and the master key are created and passed to the app (`CCA_DATABASE_URL`,
`CCA_MASTER_KEY`). After the first apply, open the app and finish **Setup** with the code from
the app's log, or set `CCA_SETUP_CODE` (and provider keys such as `ANTHROPIC_API_KEY`) through
`extra_environment`.

The database connection is encrypted. On AWS it uses `sslmode=no-verify`: Node does not trust
the RDS certificate authority by default, and the database is reachable only inside the VPC.

## Before you start

- Terraform 1.6 or later, and AWS credentials for the target account.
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

## Checks

The `deploy-lint` workflow runs `terraform fmt -check` and `terraform validate` on every
example for each pull request that touches `deploy/`.
