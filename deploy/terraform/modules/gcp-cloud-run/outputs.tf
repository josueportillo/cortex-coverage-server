output "url" {
  description = "The app's HTTPS address."
  value       = google_cloud_run_v2_service.this.uri
}

output "service_name" {
  value = google_cloud_run_v2_service.this.name
}

output "database_instance" {
  value = google_sql_database_instance.this.connection_name
}

output "master_key_secret_id" {
  description = "Secret Manager secret holding the master key. Back it up apart from the database."
  value       = google_secret_manager_secret.this["master-key"].secret_id
}
