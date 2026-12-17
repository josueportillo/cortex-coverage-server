variable "name" {
  description = "Prefix for every resource name."
  type        = string
  default     = "cortex-coverage"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{1,30}$", var.name))
    error_message = "Use 2 to 31 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "tags" {
  description = "Tags added to every resource."
  type        = map(string)
  default     = {}
}

# ---------------------------------------------------------------- network

variable "vpc_cidr" {
  description = "CIDR of the new VPC. Two public and two private subnets are carved out of it."
  type        = string
  default     = "10.40.0.0/16"
}

variable "availability_zone_count" {
  description = "Availability zones to spread subnets over (2 or 3)."
  type        = number
  default     = 2

  validation {
    condition     = var.availability_zone_count >= 2 && var.availability_zone_count <= 3
    error_message = "Use 2 or 3 availability zones."
  }
}

variable "single_nat_gateway" {
  description = "One NAT gateway for all private subnets (cheaper) instead of one per zone (survives a zone outage)."
  type        = bool
  default     = true
}

# ---------------------------------------------------------------- app

variable "image" {
  description = "Container image, for example ghcr.io/josueportillo/cortex-coverage-server:0.1.0 or an ECR URI."
  type        = string
}

variable "registry_credentials_secret_arn" {
  description = "Secrets Manager secret with {\"username\",\"password\"} for a private registry such as GHCR. Leave null for ECR or a public image."
  type        = string
  default     = null
}

variable "cpu_architecture" {
  description = "X86_64 or ARM64 (Graviton, cheaper). The release image is built for both."
  type        = string
  default     = "ARM64"

  validation {
    condition     = contains(["X86_64", "ARM64"], var.cpu_architecture)
    error_message = "Use X86_64 or ARM64."
  }
}

variable "task_cpu" {
  description = "Fargate task CPU units (256 = 0.25 vCPU)."
  type        = number
  default     = 512
}

variable "task_memory" {
  description = "Fargate task memory in MiB."
  type        = number
  default     = 1024
}

variable "desired_count" {
  description = "Tasks to run when autoscaling is at rest."
  type        = number
  default     = 2
}

variable "max_count" {
  description = "Upper bound for CPU-based autoscaling. Equal to desired_count turns autoscaling off."
  type        = number
  default     = 6
}

variable "log_level" {
  description = "CCA_LOG_LEVEL for the app."
  type        = string
  default     = "info"
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the app's logs."
  type        = number
  default     = 30
}

variable "extra_environment" {
  description = "More environment variables for the app container."
  type        = map(string)
  default     = {}
}

# ---------------------------------------------------------------- load balancer

variable "certificate_arn" {
  description = "ACM certificate for HTTPS. Null serves plain HTTP on port 80 only: for a first test, never for real data."
  type        = string
  default     = null
}

variable "allowed_cidrs" {
  description = "Who may reach the load balancer."
  type        = list(string)
  default     = ["0.0.0.0/0"]
}

variable "internal" {
  description = "An internal load balancer, reachable only from inside the VPC (and peered networks or VPN)."
  type        = bool
  default     = false
}

# ---------------------------------------------------------------- database

variable "db_instance_class" {
  description = "RDS instance class."
  type        = string
  default     = "db.t4g.micro"
}

variable "db_allocated_storage" {
  description = "Initial storage in GiB; it grows on its own up to 5 times this."
  type        = number
  default     = 20
}

variable "db_multi_az" {
  description = "A standby in a second zone. Doubles the database cost."
  type        = bool
  default     = false
}

variable "db_backup_retention_days" {
  description = "Days of automated RDS backups (point-in-time restore)."
  type        = number
  default     = 14
}

variable "deletion_protection" {
  description = "Protect the database and the load balancer from deletion. Turn off before terraform destroy."
  type        = bool
  default     = true
}
