output "url" {
  description = "Where the app answers. Point your DNS name at load_balancer_dns_name for HTTPS."
  value       = "${var.certificate_arn == null ? "http" : "https"}://${aws_lb.this.dns_name}/"
}

output "load_balancer_dns_name" {
  description = "Create a CNAME (or a Route 53 alias) from your domain to this name."
  value       = aws_lb.this.dns_name
}

output "load_balancer_zone_id" {
  description = "For a Route 53 alias record."
  value       = aws_lb.this.zone_id
}

output "vpc_id" {
  value = aws_vpc.this.id
}

output "private_subnet_ids" {
  value = aws_subnet.private[*].id
}

output "ecs_cluster_name" {
  value = aws_ecs_cluster.this.name
}

output "ecs_service_name" {
  value = aws_ecs_service.app.name
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.app.name
}

output "database_endpoint" {
  value = aws_db_instance.this.endpoint
}

output "database_url_secret_arn" {
  description = "Secrets Manager secret holding the PostgreSQL URL."
  value       = aws_secretsmanager_secret.database_url.arn
}

output "master_key_secret_arn" {
  description = "Secrets Manager secret holding the master key. Back it up apart from the database."
  value       = aws_secretsmanager_secret.master_key.arn
}
