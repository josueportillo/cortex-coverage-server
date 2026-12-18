# Cortex Coverage on Azure Container Apps with PostgreSQL Flexible Server.
#
#   az login
#   cp terraform.tfvars.example terraform.tfvars   # then edit it
#   terraform init
#   terraform apply

terraform {
  required_version = ">= 1.6"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = ">= 4.0, < 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.6, < 4.0"
    }
  }

  # Keep the state in a storage account for anything beyond a trial: it holds the database
  # password and the master key.
  # backend "azurerm" {
  #   resource_group_name  = "tfstate"
  #   storage_account_name = "mytfstate"
  #   container_name       = "tfstate"
  #   key                  = "cortex-coverage.tfstate"
  #   use_azuread_auth     = true
  # }
}

variable "subscription_id" {
  description = "Azure subscription to deploy into."
  type        = string
}

variable "location" {
  description = "Azure region."
  type        = string
  default     = "eastus2"
}

variable "name" {
  description = "Resource group and resource name prefix; also the PostgreSQL server name, unique in Azure."
  type        = string
  default     = "cortex-coverage"
}

variable "image" {
  description = "Container image with its tag."
  type        = string
}

variable "registry_username" {
  description = "GitHub user name, while the GHCR image is private."
  type        = string
  default     = null
}

variable "registry_password" {
  description = "GitHub token with read:packages, while the GHCR image is private."
  type        = string
  default     = null
  sensitive   = true
}

provider "azurerm" {
  features {}
  subscription_id = var.subscription_id
}

module "cortex_coverage" {
  source = "../../modules/azure-container-apps"

  name              = var.name
  location          = var.location
  image             = var.image
  registry_username = var.registry_username
  registry_password = var.registry_password
}

output "url" {
  value = module.cortex_coverage.url
}

output "master_key" {
  value     = module.cortex_coverage.master_key
  sensitive = true
}
