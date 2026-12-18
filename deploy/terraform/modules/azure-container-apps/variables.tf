variable "name" {
  description = "Name of the resource group and prefix of every resource. Also names the PostgreSQL server, which must be unique in Azure."
  type        = string
  default     = "cortex-coverage"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,30}$", var.name))
    error_message = "Use 3 to 31 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "location" {
  description = "Azure region, for example eastus2 or westeurope."
  type        = string
}

variable "tags" {
  description = "Tags added to every resource."
  type        = map(string)
  default     = {}
}

variable "vnet_cidr" {
  description = "Address space of the new VNet (a /16). Container Apps get a /23, PostgreSQL a /24."
  type        = string
  default     = "10.41.0.0/16"
}

variable "image" {
  description = "Container image with its tag, for example ghcr.io/josueportillo/cortex-coverage-server:0.1.0."
  type        = string
}

variable "registry_username" {
  description = "User name for a private registry (the image's host). Null for a public image."
  type        = string
  default     = null
}

variable "registry_password" {
  description = "Password or token for registry_username, such as a GitHub token with read:packages."
  type        = string
  default     = null
  sensitive   = true
}

variable "cpu" {
  description = "vCPU per replica. Container Apps pairs it with memory: 0.5 with 1Gi, 1 with 2Gi."
  type        = number
  default     = 0.5
}

variable "memory" {
  description = "Memory per replica."
  type        = string
  default     = "1Gi"
}

variable "min_replicas" {
  description = "Replicas kept running. 0 lets the app sleep when idle (slower first request)."
  type        = number
  default     = 1
}

variable "max_replicas" {
  description = "Upper bound for HTTP-based scaling."
  type        = number
  default     = 5
}

variable "log_level" {
  description = "CCA_LOG_LEVEL for the app."
  type        = string
  default     = "info"
}

variable "log_retention_days" {
  description = "Log Analytics retention."
  type        = number
  default     = 30
}

variable "db_sku_name" {
  description = "PostgreSQL Flexible Server SKU."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "db_storage_mb" {
  description = "Initial PostgreSQL storage in MB; it grows on its own."
  type        = number
  default     = 32768
}

variable "db_backup_retention_days" {
  description = "Days of PostgreSQL backups (7 to 35)."
  type        = number
  default     = 14
}
