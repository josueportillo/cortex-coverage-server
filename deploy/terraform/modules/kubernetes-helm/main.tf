# Installs the cortex-coverage Helm chart into an existing Kubernetes cluster (EKS, AKS, GKE or
# any other), with the database URL and the master key as Secrets. The caller configures the
# kubernetes and helm providers for its cluster.

terraform {
  required_version = ">= 1.6"

  required_providers {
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

variable "namespace" {
  description = "Namespace to create and install into."
  type        = string
  default     = "cortex-coverage"
}

variable "release_name" {
  description = "Helm release name."
  type        = string
  default     = "cortex-coverage"
}

variable "chart_path" {
  description = "Path to the chart. The default is the chart in this repository."
  type        = string
  default     = null
}

variable "image_repository" {
  description = "Image repository."
  type        = string
  default     = "ghcr.io/josueportillo/cortex-coverage-server"
}

variable "image_tag" {
  description = "Image tag (X.Y.Z, no v). Null uses the chart's appVersion."
  type        = string
  default     = null
}

variable "database_url" {
  description = "PostgreSQL connection URL. Null keeps SQLite on a volume, in one pod."
  type        = string
  default     = null
  sensitive   = true
}

variable "hostname" {
  description = "Public host name for the Ingress. Null creates no Ingress."
  type        = string
  default     = null
}

variable "ingress_class_name" {
  description = "IngressClass, for example alb (AWS Load Balancer Controller), nginx or traefik."
  type        = string
  default     = null
}

variable "ingress_annotations" {
  description = "Ingress annotations, for example the AWS Load Balancer Controller's or cert-manager's."
  type        = map(string)
  default     = {}
}

variable "tls_secret_name" {
  description = "Secret holding the TLS certificate for hostname (for example made by cert-manager). Null: TLS is handled outside the Ingress, such as by an ALB with ACM."
  type        = string
  default     = null
}

variable "values" {
  description = "More chart values, merged over the ones this module sets."
  type        = any
  default     = {}
}

resource "kubernetes_namespace_v1" "this" {
  metadata {
    name = var.namespace
    labels = {
      "pod-security.kubernetes.io/enforce" = "restricted"
    }
  }
}

# 32 random bytes, base64: the format the server expects in CCA_MASTER_KEY.
resource "random_bytes" "master_key" {
  length = 32
}

resource "kubernetes_secret_v1" "master_key" {
  metadata {
    name      = "${var.release_name}-master-key"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  data = {
    master-key = random_bytes.master_key.base64
  }
}

resource "kubernetes_secret_v1" "database" {
  count = var.database_url == null ? 0 : 1
  metadata {
    name      = "${var.release_name}-database"
    namespace = kubernetes_namespace_v1.this.metadata[0].name
  }
  data = {
    url = var.database_url
  }
}

locals {
  # One values document per concern, so each keeps its own shape; Helm merges them in order.
  values = concat(
    [yamlencode({
      image     = { repository = var.image_repository }
      masterKey = { existingSecret = kubernetes_secret_v1.master_key.metadata[0].name }
    })],
    var.image_tag == null ? [] : [yamlencode({ image = { tag = var.image_tag } })],
    var.database_url == null ? [] : [yamlencode({
      database = { existingSecret = kubernetes_secret_v1.database[0].metadata[0].name }
    })],
    var.hostname == null ? [] : [yamlencode({
      ingress = {
        enabled     = true
        className   = var.ingress_class_name == null ? "" : var.ingress_class_name
        annotations = var.ingress_annotations
        hosts       = [{ host = var.hostname, paths = [{ path = "/", pathType = "Prefix" }] }]
        tls         = var.tls_secret_name == null ? [] : [{ secretName = var.tls_secret_name, hosts = [var.hostname] }]
      }
    })],
    [yamlencode(var.values)],
  )
}

resource "helm_release" "this" {
  name      = var.release_name
  namespace = kubernetes_namespace_v1.this.metadata[0].name
  chart     = coalesce(var.chart_path, "${path.module}/../../../helm/cortex-coverage")
  values    = local.values
  wait      = true
  timeout   = 600
}

output "namespace" {
  value = kubernetes_namespace_v1.this.metadata[0].name
}

output "release_name" {
  value = helm_release.this.name
}

output "master_key_secret_name" {
  description = "Back up this Secret apart from the database: the stored provider keys need it."
  value       = kubernetes_secret_v1.master_key.metadata[0].name
}
