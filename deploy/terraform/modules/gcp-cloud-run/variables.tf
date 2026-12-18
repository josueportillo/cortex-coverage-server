variable "project_id" {
  description = "Google Cloud project to deploy into."
  type        = string
}

variable "region" {
  description = "Region, for example us-central1 or europe-west1."
  type        = string
}

variable "name" {
  description = "Prefix for every resource name."
  type        = string
  default     = "cortex-coverage"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{5,28}$", var.name))
    error_message = "Use 6 to 29 lowercase letters, digits or hyphens, starting with a letter (service account ids need 6)."
  }
}

variable "labels" {
  description = "Labels added to the resources that take them."
  type        = map(string)
  default     = {}
}

variable "subnet_cidr" {
  description = "Subnet for Cloud Run's direct VPC egress."
  type        = string
  default     = "10.42.0.0/24"
}

variable "image" {
  description = "Image Cloud Run can pull: Artifact Registry (a remote repository can proxy ghcr.io) or Docker Hub, with its tag."
  type        = string
}

variable "cpu" {
  description = "CPU limit per instance."
  type        = string
  default     = "1"
}

variable "memory" {
  description = "Memory limit per instance."
  type        = string
  default     = "1Gi"
}

variable "min_instances" {
  description = "Instances kept warm. 0 lets the app sleep when idle (slower first request)."
  type        = number
  default     = 1
}

variable "max_instances" {
  description = "Upper bound for request-based scaling."
  type        = number
  default     = 5
}

variable "log_level" {
  description = "CCA_LOG_LEVEL for the app."
  type        = string
  default     = "info"
}

variable "public" {
  description = "Let anyone on the internet reach the service. False requires roles/run.invoker."
  type        = bool
  default     = true
}

variable "db_tier" {
  description = "Cloud SQL machine tier."
  type        = string
  default     = "db-custom-1-3840"
}

variable "db_disk_size_gb" {
  description = "Initial disk in GB; it grows on its own."
  type        = number
  default     = 20
}

variable "db_high_availability" {
  description = "A standby in a second zone. Doubles the database cost."
  type        = bool
  default     = false
}

variable "db_backup_retention_days" {
  description = "Daily backups to keep."
  type        = number
  default     = 14
}

variable "deletion_protection" {
  description = "Protect the database and the service from deletion. Turn off before terraform destroy."
  type        = bool
  default     = true
}
