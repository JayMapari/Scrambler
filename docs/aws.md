# AWS preparation

Deployment is deferred. The [CloudFormation template](../infra/scrambler.yaml) is a local proposal. CI lints it and runs `python infra/test_monitoring.py`; neither step deploys it. Check the template locally with `python -m pip install cfn-lint==1.64.0` and `cfn-lint infra/scrambler.yaml`. The local PostgreSQL backup and restore drill is `python -m tests.recovery` from `backend`. API and error responses include `X-Content-Type-Options: nosniff`.

## Proposed topology

Two private ECS Fargate tasks serve the combined React and FastAPI image behind an HTTPS [Application Load Balancer](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/alb.html). This keeps the existing same-origin API, PKCE callback and browser exports together. The SRS suggests Amplify for the frontend. The combined image is a design choice for review. Separate Amplify hosting would require its own build and same-origin API routing.

The template creates a cluster, service, task definition, task and execution roles, load balancer, target group, HTTPS listener, security groups, database ingress rule, private archive bucket, bucket policy, log group and two alarms. It requires an existing network, ECR image, certificate, PostgreSQL instance, Cognito configuration, secrets and SNS topic. It does not manage DNS, create user accounts or automatically migrate SQLite data.

## Before any rollout

1. Confirm environment, AWS account, region, domain, costs, role policy, model use, document and log retention. Review the change set, including the new inbound rule on the supplied database security group. Budget for the load balancer, two continuous tasks, egress, database, storage, logs and model calls.
2. Supply public and private subnets in at least two matching availability zones in one VPC. Private tasks need outbound HTTPS for ECR, logging, secrets, S3, Cognito signing keys and Gemini. Supply an ACM certificate for the intended hostname. Use a dedicated private PostgreSQL security group on TCP 5432.
3. Use one Cognito pool per database and a public code-flow client. Register the exact HTTPS origin with trailing slash for callback and sign-out. Follow the [account setup](../README.md#backend-and-storage-modes). Build the root Dockerfile for Linux amd64 with `SCRAMBLER_MODE=projects`, `VITE_COGNITO_ORIGIN` and `VITE_COGNITO_CLIENT_ID` as build arguments. Pin the resulting ECR digest. Supply the matching issuer and client ID to the template.
4. Supply two [Secrets Manager references](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/specifying-sensitive-data.html), one for each raw value. Use a Gemini key and a PostgreSQL URL with certificate verification and a trusted CA available in the image. Use the default Secrets Manager encryption key or grant narrowly scoped decryption rights for a custom key. Rotate secrets by replacing tasks. Keep credentials out of builds and template parameters.
5. Take a PostgreSQL snapshot and test its restore on an isolated instance. Initialize tables with `python -m app.database` under a schema owner. For the application use a separate database login with schema usage, required DML and access to the audit sequence. The combined image also checks for missing tables on startup. Plan explicit migrations before any non-additive change. Keep automated backups and point-in-time recovery enabled.
6. Select an SNS topic with confirmed subscribers and permissions for CloudWatch. Review public endpoint policy, rate limiting, sign-up restrictions, data handling and alarm thresholds before exposing a paid model.

## Archive and monitoring

The task role has get and put access under `briefs/` in one versioned S3 bucket. It has no delete or list grant. The bucket blocks public access, requires TLS and enforces [conditional writes](https://docs.aws.amazon.com/AmazonS3/latest/userguide/conditional-writes.html). It is retained on stack removal or replacement. Use one bucket per database. Restoring a database requires the matching bucket and access policy. Reconcile unreferenced objects against the database before any removal. No automatic expiration is configured.

The container disables default access logging. API logs include the route template, method, response status and duration in milliseconds. The proposed CloudWatch log retention is 30 days. One alarm watches for fewer than one healthy target for three minutes, including missing data. The other watches for at least five target 5xx responses in five minutes. These thresholds are initial values. Readiness checks all five tables. It does not call Gemini, Cognito or S3.

## Staging verification and rollback

After deployment is authorized, verify the HTTPS hostname, callback, sign-out, anonymous 401 and sign-in with two synthetic accounts. Create a sample project, grant a role, record a decision, archive an earlier version, verify access after restart and revoke the grant. Confirm a revoked account cannot fetch the file. Inspect CloudWatch for redacted events and test SNS delivery. Check database restore and archive retrieval before accepting production traffic.

If a release fails, restore the previous image digest and configuration. ECS deployment rollback requires a previously successful deployment. Preserve the database and bucket. After any data restore, reconcile grants and revocations before reopening access. A database rollback can otherwise restore a revoked membership.
