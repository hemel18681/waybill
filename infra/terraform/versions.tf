terraform {
  required_version = ">= 1.6"
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.80"
    }
  }
}

# Real AWS by default. For LocalStack: terraform apply -var-file=localstack.tfvars
provider "aws" {
  region                      = var.region
  access_key                  = var.localstack ? "test" : null
  secret_key                  = var.localstack ? "test" : null
  skip_credentials_validation = var.localstack
  skip_metadata_api_check     = var.localstack
  skip_requesting_account_id  = var.localstack
  s3_use_path_style           = var.localstack

  dynamic "endpoints" {
    for_each = var.localstack ? [1] : []
    content {
      apigateway   = var.localstack_endpoint
      apigatewayv2 = var.localstack_endpoint
      cloudwatch   = var.localstack_endpoint
      events       = var.localstack_endpoint
      iam          = var.localstack_endpoint
      lambda       = var.localstack_endpoint
      logs         = var.localstack_endpoint
      scheduler    = var.localstack_endpoint
      sns          = var.localstack_endpoint
      sqs          = var.localstack_endpoint
      sts          = var.localstack_endpoint
    }
  }

  default_tags {
    tags = { Project = "waybill" }
  }
}
