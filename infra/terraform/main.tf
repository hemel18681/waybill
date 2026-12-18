locals {
  # The same file the API's routing test reads, so code and infrastructure can't drift apart.
  routing = jsondecode(file("${path.module}/../routing.json"))
  queues  = toset(keys(local.routing))
  handler = {
    payments      = "handlers.payments"
    inventory     = "handlers.inventory"
    orders        = "handlers.orders"
    notifications = "handlers.notifications"
  }
}

# ---------- One topic, fanned out to a queue per worker ----------

resource "aws_sns_topic" "orders" {
  name = "${var.prefix}orders"
}

resource "aws_sqs_queue" "dlq" {
  for_each                  = local.queues
  name                      = "${var.prefix}${each.key}-dlq"
  message_retention_seconds = 1209600 # 14 days, the most SQS allows
}

resource "aws_sqs_queue" "work" {
  for_each                   = local.queues
  name                       = "${var.prefix}${each.key}"
  visibility_timeout_seconds = var.visibility_timeout_seconds
  message_retention_seconds  = 345600 # 4 days
  receive_wait_time_seconds  = 20     # long polling: fewer empty receives, which keeps it in the free tier
  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = var.max_receives
  })
}

# Retry from the dashboard moves dead letters back with StartMessageMoveTask, which needs this.
resource "aws_sqs_queue_redrive_allow_policy" "dlq" {
  for_each  = local.queues
  queue_url = aws_sqs_queue.dlq[each.key].id
  redrive_allow_policy = jsonencode({
    redrivePermission = "byQueue"
    sourceQueueArns   = [aws_sqs_queue.work[each.key].arn]
  })
}

resource "aws_sqs_queue_policy" "from_topic" {
  for_each  = local.queues
  queue_url = aws_sqs_queue.work[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "sns.amazonaws.com" }
      Action    = "sqs:SendMessage"
      Resource  = aws_sqs_queue.work[each.key].arn
      Condition = { ArnEquals = { "aws:SourceArn" = aws_sns_topic.orders.arn } }
    }]
  })
}

resource "aws_sns_topic_subscription" "queue" {
  for_each             = local.queues
  topic_arn            = aws_sns_topic.orders.arn
  protocol             = "sqs"
  endpoint             = aws_sqs_queue.work[each.key].arn
  raw_message_delivery = true
  # Each queue only gets the event types its worker reads (infra/routing.json).
  filter_policy_scope = "MessageAttributes"
  filter_policy       = jsonencode({ type = local.routing[each.key] })
}

# ---------- Workers as Lambda functions ----------

data "aws_iam_policy_document" "assume_lambda" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "worker" {
  name               = "${var.prefix}worker"
  assume_role_policy = data.aws_iam_policy_document.assume_lambda.json
}

resource "aws_iam_role_policy_attachment" "logs" {
  role       = aws_iam_role.worker.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Least privilege: read and delete from its own queues, publish to the one topic.
data "aws_iam_policy_document" "worker" {
  statement {
    actions   = ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes", "sqs:GetQueueUrl", "sqs:ChangeMessageVisibility"]
    resources = concat([for q in aws_sqs_queue.work : q.arn], [for q in aws_sqs_queue.dlq : q.arn])
  }
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.orders.arn]
  }
}

resource "aws_iam_role_policy" "worker" {
  name   = "${var.prefix}worker"
  role   = aws_iam_role.worker.id
  policy = data.aws_iam_policy_document.worker.json
}

locals {
  lambda_env = {
    NODE_ENV         = "production"
    DATABASE_URL     = var.database_url
    SNS_TOPIC_ARN    = aws_sns_topic.orders.arn
    QUEUE_PREFIX     = var.prefix
    MAX_RECEIVES     = tostring(var.max_receives)
    SLOW_PAYMENT_MS  = tostring(var.slow_payment_ms)
    AWS_ENDPOINT_URL = var.localstack ? "http://localstack:4566" : ""
    NODE_OPTIONS     = "--enable-source-maps"
  }
}

resource "aws_lambda_function" "worker" {
  for_each         = local.queues
  function_name    = "${var.prefix}${each.key}"
  role             = aws_iam_role.worker.arn
  runtime          = "nodejs22.x"
  handler          = local.handler[each.key]
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)
  memory_size      = 256
  timeout          = min(25, var.visibility_timeout_seconds - 5)
  # A few at a time is plenty for the demo and keeps a free Postgres from running out of connections.
  reserved_concurrent_executions = var.localstack ? null : 2
  environment {
    variables = local.lambda_env
  }
}

resource "aws_cloudwatch_log_group" "worker" {
  for_each          = local.queues
  name              = "/aws/lambda/${var.prefix}${each.key}"
  retention_in_days = 7
}

resource "aws_lambda_event_source_mapping" "worker" {
  for_each                           = local.queues
  event_source_arn                   = aws_sqs_queue.work[each.key].arn
  function_name                      = aws_lambda_function.worker[each.key].arn
  batch_size                         = 10
  maximum_batching_window_in_seconds = 1
  # The handler returns batchItemFailures, so one bad message doesn't send the other nine round again.
  function_response_types = ["ReportBatchItemFailures"]
  scaling_config {
    maximum_concurrency = 2
  }
}

# ---------- The outbox relay, once a minute, as a safety net ----------

resource "aws_lambda_function" "relay" {
  function_name    = "${var.prefix}relay"
  role             = aws_iam_role.worker.arn
  runtime          = "nodejs22.x"
  handler          = "handlers.relay"
  filename         = var.lambda_zip
  source_code_hash = filebase64sha256(var.lambda_zip)
  memory_size      = 256
  timeout          = 30
  environment {
    variables = local.lambda_env
  }
}

resource "aws_cloudwatch_event_rule" "relay" {
  name                = "${var.prefix}relay"
  schedule_expression = var.relay_every_minutes == 1 ? "rate(1 minute)" : "rate(${var.relay_every_minutes} minutes)"
}

resource "aws_cloudwatch_event_target" "relay" {
  rule = aws_cloudwatch_event_rule.relay.name
  arn  = aws_lambda_function.relay.arn
}

resource "aws_lambda_permission" "relay" {
  statement_id  = "AllowSchedule"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.relay.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.relay.arn
}

# ---------- An alarm when anything lands in a dead-letter queue ----------

resource "aws_sns_topic" "alarms" {
  name = "${var.prefix}alarms"
}

resource "aws_sns_topic_subscription" "alarm_email" {
  count     = var.alarm_email == "" ? 0 : 1
  topic_arn = aws_sns_topic.alarms.arn
  protocol  = "email"
  endpoint  = var.alarm_email
}

resource "aws_cloudwatch_metric_alarm" "dead_letters" {
  for_each            = local.queues
  alarm_name          = "${var.prefix}${each.key}-dead-letters"
  alarm_description   = "Messages failed ${var.max_receives} times and are waiting in the ${each.key} dead-letter queue. Open Queues in the dashboard to retry or discard them."
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = aws_sqs_queue.dlq[each.key].name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.alarms.arn]
}

# ---------- API Gateway in front of the NestJS API ----------

resource "aws_apigatewayv2_api" "http" {
  count         = var.api_origin == "" ? 0 : 1
  name          = "${var.prefix}api"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "api" {
  count              = var.api_origin == "" ? 0 : 1
  api_id             = aws_apigatewayv2_api.http[0].id
  integration_type   = "HTTP_PROXY"
  integration_method = "ANY"
  integration_uri    = "${trimsuffix(var.api_origin, "/")}/api/{proxy}"
}

resource "aws_apigatewayv2_route" "api" {
  count     = var.api_origin == "" ? 0 : 1
  api_id    = aws_apigatewayv2_api.http[0].id
  route_key = "ANY /api/{proxy+}"
  target    = "integrations/${aws_apigatewayv2_integration.api[0].id}"
}

resource "aws_apigatewayv2_stage" "default" {
  count       = var.api_origin == "" ? 0 : 1
  api_id      = aws_apigatewayv2_api.http[0].id
  name        = "$default"
  auto_deploy = true
  # A public demo should not be able to run up a bill: the gateway turns away floods before the API sees them.
  default_route_settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }
}
