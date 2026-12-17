# Cortex Coverage on AWS: ECS on Fargate behind an Application Load Balancer, PostgreSQL on RDS,
# secrets in Secrets Manager, all in a new VPC.
#
#   cp terraform.tfvars.example terraform.tfvars   # then edit it
#   terraform init
#   terraform apply

terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = ">= 6.0, < 7.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6, < 4.0"
    }
  }

  # Keep the state in S3 for anything beyond a trial: it holds the database password.
  # backend "s3" {
  #   bucket       = "my-terraform-state"
  #   key          = "cortex-coverage/terraform.tfstate"
  #   region       = "us-east-1"
  #   encrypt      = true
  #   use_lockfile = true
  # }
}

variable "region" {
  description = "AWS region."
  type        = string
  default     = "us-east-1"
}

variable "image" {
  description = "Container image with its tag, for example ghcr.io/josueportillo/cortex-coverage-server:0.1.0."
  type        = string
}

variable "registry_credentials_secret_arn" {
  description = "Secrets Manager secret with a GHCR user name and token, while the image is private."
  type        = string
  default     = null
}

variable "certificate_arn" {
  description = "ACM certificate for your domain, in the same region. Null serves plain HTTP for a first test."
  type        = string
  default     = null
}

variable "deletion_protection" {
  description = "Turn off before terraform destroy."
  type        = bool
  default     = true
}

provider "aws" {
  region = var.region

  default_tags {
    tags = { Project = "cortex-coverage" }
  }
}

module "cortex_coverage" {
  source = "../../modules/aws-ecs"

  image                           = var.image
  registry_credentials_secret_arn = var.registry_credentials_secret_arn
  certificate_arn                 = var.certificate_arn
  deletion_protection             = var.deletion_protection
}

output "url" {
  value = module.cortex_coverage.url
}

output "load_balancer_dns_name" {
  value = module.cortex_coverage.load_balancer_dns_name
}

output "master_key_secret_arn" {
  value = module.cortex_coverage.master_key_secret_arn
}
