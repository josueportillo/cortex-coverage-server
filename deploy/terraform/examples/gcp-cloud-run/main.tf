# Cortex Coverage on Google Cloud Run with Cloud SQL for PostgreSQL.
#
#   gcloud auth application-default login
#   cp terraform.tfvars.example terraform.tfvars   # then edit it
#   terraform init
#   terraform apply

terraform {
  required_version = ">= 1.6"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = ">= 6.0, < 8.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6, < 4.0"
    }
  }

  # Keep the state in a bucket for anything beyond a trial: it holds the database password and
  # the master key.
  # backend "gcs" {
  #   bucket = "my-terraform-state"
  #   prefix = "cortex-coverage"
  # }
}

variable "project_id" {
  description = "Google Cloud project."
  type        = string
}

variable "region" {
  description = "Region."
  type        = string
  default     = "us-central1"
}

variable "image" {
  description = "Image in Artifact Registry (or Docker Hub) with its tag."
  type        = string
}

variable "deletion_protection" {
  description = "Turn off before terraform destroy."
  type        = bool
  default     = true
}

provider "google" {
  project = var.project_id
  region  = var.region
}

module "cortex_coverage" {
  source = "../../modules/gcp-cloud-run"

  project_id          = var.project_id
  region              = var.region
  image               = var.image
  deletion_protection = var.deletion_protection
}

output "url" {
  value = module.cortex_coverage.url
}

output "master_key_secret_id" {
  value = module.cortex_coverage.master_key_secret_id
}
