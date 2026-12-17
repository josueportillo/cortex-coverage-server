# Cortex Coverage on an existing EKS cluster, through the Helm chart. Expects the AWS Load
# Balancer Controller in the cluster for the Ingress (IngressClass "alb"), and an ACM
# certificate for the host name.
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
    kubernetes = {
      source  = "hashicorp/kubernetes"
      version = ">= 2.30"
    }
    helm = {
      source  = "hashicorp/helm"
      version = ">= 3.0, < 4.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6, < 4.0"
    }
  }
}

variable "region" {
  description = "AWS region of the cluster."
  type        = string
  default     = "us-east-1"
}

variable "cluster_name" {
  description = "Name of the existing EKS cluster."
  type        = string
}

variable "image_tag" {
  description = "Image tag, X.Y.Z without v. Null uses the chart's appVersion."
  type        = string
  default     = null
}

variable "hostname" {
  description = "Public host name, for example cortex.example.com."
  type        = string
}

variable "certificate_arn" {
  description = "ACM certificate for hostname."
  type        = string
}

variable "database_url" {
  description = "PostgreSQL URL, for example from RDS (add ?sslmode=no-verify, or verify-full with a trusted CA). Null keeps SQLite on a volume, in one pod."
  type        = string
  default     = null
  sensitive   = true
}

provider "aws" {
  region = var.region
}

data "aws_eks_cluster" "this" {
  name = var.cluster_name
}

provider "kubernetes" {
  host                   = data.aws_eks_cluster.this.endpoint
  cluster_ca_certificate = base64decode(data.aws_eks_cluster.this.certificate_authority[0].data)

  exec {
    api_version = "client.authentication.k8s.io/v1beta1"
    command     = "aws"
    args        = ["eks", "get-token", "--cluster-name", var.cluster_name, "--region", var.region]
  }
}

provider "helm" {
  kubernetes = {
    host                   = data.aws_eks_cluster.this.endpoint
    cluster_ca_certificate = base64decode(data.aws_eks_cluster.this.certificate_authority[0].data)

    exec = {
      api_version = "client.authentication.k8s.io/v1beta1"
      command     = "aws"
      args        = ["eks", "get-token", "--cluster-name", var.cluster_name, "--region", var.region]
    }
  }
}

module "cortex_coverage" {
  source = "../../modules/kubernetes-helm"

  image_tag          = var.image_tag
  database_url       = var.database_url
  hostname           = var.hostname
  ingress_class_name = "alb"
  ingress_annotations = {
    "alb.ingress.kubernetes.io/scheme"           = "internet-facing"
    "alb.ingress.kubernetes.io/target-type"      = "ip"
    "alb.ingress.kubernetes.io/certificate-arn"  = var.certificate_arn
    "alb.ingress.kubernetes.io/listen-ports"     = "[{\"HTTP\":80},{\"HTTPS\":443}]"
    "alb.ingress.kubernetes.io/ssl-redirect"     = "443"
    "alb.ingress.kubernetes.io/healthcheck-path" = "/readyz"
  }
}

output "namespace" {
  value = module.cortex_coverage.namespace
}

output "master_key_secret_name" {
  value = module.cortex_coverage.master_key_secret_name
}
