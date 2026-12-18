output "sns_topic_arn" {
  description = "Put this in SNS_TOPIC_ARN for the API."
  value       = aws_sns_topic.orders.arn
}

output "queue_urls" {
  value = { for k, q in aws_sqs_queue.work : k => q.url }
}

output "api_url" {
  description = "Point the dashboard's API_ORIGIN here."
  value       = var.api_origin == "" ? null : aws_apigatewayv2_api.http[0].api_endpoint
}
