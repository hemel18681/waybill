variable "region" {
  type    = string
  default = "us-east-1"
}

variable "prefix" {
  description = "Put in front of every name. Must match QUEUE_PREFIX in the API."
  type        = string
  default     = "waybill-"
}

variable "localstack" {
  description = "Point the provider at LocalStack instead of AWS."
  type        = bool
  default     = false
}

variable "localstack_endpoint" {
  type    = string
  default = "http://localhost:4566"
}

variable "database_url" {
  description = "Postgres the workers write to (for example Neon's free tier, with ?sslmode=require). Kept out of git: pass it with TF_VAR_database_url."
  type        = string
  sensitive   = true
}

variable "api_origin" {
  description = "Where the NestJS API container runs (Render, Koyeb, Fly or your own box). API Gateway forwards /api/* here. Leave empty to skip API Gateway."
  type        = string
  default     = ""
}

variable "lambda_zip" {
  description = "Built by npm run package:lambda."
  type        = string
  default     = "../build/lambda.zip"
}

variable "max_receives" {
  description = "Tries before a message moves to its dead-letter queue. Must match MAX_RECEIVES in the API."
  type        = number
  default     = 3
}

variable "visibility_timeout_seconds" {
  description = "How long a received message stays hidden. At least the worker Lambda's timeout."
  type        = number
  default     = 30
}

variable "slow_payment_ms" {
  type    = number
  default = 4000
}

variable "alarm_email" {
  description = "Gets an email when a dead-letter queue has messages. Leave empty for no email (the alarm still shows in CloudWatch). AWS sends a confirmation link first."
  type        = string
  default     = ""
}

variable "relay_every_minutes" {
  description = "How often the scheduled relay publishes anything the API's own kick missed."
  type        = number
  default     = 1
}
