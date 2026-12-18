#!/usr/bin/env bash
# Creates the topic, queues, dead-letter queues and filtered subscriptions in LocalStack,
# reading infra/routing.json, so the API can run with BUS=aws and no AWS account.
# LocalStack runs this itself on start (see docker-compose.yml). To run by hand:
#   AWS_ENDPOINT_URL=http://localhost:4566 bash infra/localstack/init.sh
# Terraform does the same and more (Lambda, alarms); this script is the quick path.
set -euo pipefail

ENDPOINT="${AWS_ENDPOINT_URL:-http://localhost:4566}"
REGION="${AWS_REGION:-us-east-1}"
PREFIX="${QUEUE_PREFIX:-waybill-}"
MAX_RECEIVES="${MAX_RECEIVES:-3}"
ROUTING="${ROUTING_FILE:-$(dirname "$0")/../routing.json}"
[ -f "$ROUTING" ] || ROUTING=/etc/waybill/routing.json

# Inside the LocalStack container the CLI is awslocal; on your machine it is the normal aws CLI.
if command -v aws >/dev/null 2>&1; then
  aws() { command aws --endpoint-url "$ENDPOINT" --region "$REGION" "$@"; }
else
  aws() { awslocal --region "$REGION" "$@"; }
fi
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}" AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"

TOPIC_ARN=$(aws sns create-topic --name "${PREFIX}orders" --query TopicArn --output text)
echo "topic $TOPIC_ARN"

for QUEUE in $(python3 -c "import json,sys; print(' '.join(json.load(open(sys.argv[1]))))" "$ROUTING"); do
  DLQ_URL=$(aws sqs create-queue --queue-name "${PREFIX}${QUEUE}-dlq" --attributes MessageRetentionPeriod=1209600 --query QueueUrl --output text)
  DLQ_ARN=$(aws sqs get-queue-attributes --queue-url "$DLQ_URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)
  URL=$(aws sqs create-queue --queue-name "${PREFIX}${QUEUE}" \
    --attributes "{\"VisibilityTimeout\":\"5\",\"RedrivePolicy\":\"{\\\"deadLetterTargetArn\\\":\\\"${DLQ_ARN}\\\",\\\"maxReceiveCount\\\":\\\"${MAX_RECEIVES}\\\"}\"}" \
    --query QueueUrl --output text)
  ARN=$(aws sqs get-queue-attributes --queue-url "$URL" --attribute-names QueueArn --query Attributes.QueueArn --output text)
  FILTER=$(python3 -c "import json,sys; print(json.dumps({'type': json.load(open(sys.argv[1]))[sys.argv[2]]}))" "$ROUTING" "$QUEUE")
  aws sns subscribe --topic-arn "$TOPIC_ARN" --protocol sqs --notification-endpoint "$ARN" \
    --attributes "{\"RawMessageDelivery\":\"true\",\"FilterPolicy\":$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$FILTER")}" >/dev/null
  echo "queue ${PREFIX}${QUEUE} (dead letters after ${MAX_RECEIVES}) gets $FILTER"
done

echo "Done. Start the API with BUS=aws AWS_ENDPOINT_URL=$ENDPOINT SNS_TOPIC_ARN=$TOPIC_ARN"
