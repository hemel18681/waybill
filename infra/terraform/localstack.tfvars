# terraform apply -var-file=localstack.tfvars   (with LocalStack running: docker compose --profile aws up -d localstack)
localstack   = true
database_url = "postgres://waybill:waybill@host.docker.internal:5432/waybill"
