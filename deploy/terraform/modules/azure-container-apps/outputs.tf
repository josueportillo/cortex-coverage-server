output "url" {
  description = "The app's HTTPS address."
  value       = "https://${azurerm_container_app.this.ingress[0].fqdn}/"
}

output "resource_group_name" {
  value = azurerm_resource_group.this.name
}

output "container_app_name" {
  value = azurerm_container_app.this.name
}

output "database_fqdn" {
  value = azurerm_postgresql_flexible_server.this.fqdn
}

output "master_key" {
  description = "Back it up apart from the database: the stored provider keys need it. terraform output -raw master_key"
  value       = random_password.master_key.result
  sensitive   = true
}
