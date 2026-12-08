# Altruistic Development Release Safeguards

## Purpose

Prevent recurring deployment, identity, configuration,
artifact and administrative cleanup failures.

## Release preparation

Use Node.js 22 and the repository lockfiles.

    npm ci
    npm ci --prefix staff-ui
    npm run release:prepare
    npm test

Release preparation compiles the backend agent,
builds the Angular staff application, replaces the served
distribution and validates every distribution file by SHA-256.

The Angular base href must be /staff-v3/.

Never deploy a source archive containing an older
staff distribution than the approved release build.

CI checks committed Angular artifacts against a fresh build.

The release:prepare command is mandatory before a future
source-based Rental Assistant release. Existing legacy
deployment scripts must be reviewed before reuse.

## Environment boundaries

Rental Assistant project: altruistic-platform.

Cloud Run region: us-east5.

Cloud Tasks authentication queues: us-east1.

Cloud Scheduler:
- Staging: us-east1.
- Production: us-east4.

Do not infer Scheduler region from Cloud Run region.

Production database: rental-leads-prod.
Production scope: rental-live.

Staging database: rental-email-staging.
Staging scope: rental-staging.

Use explicit project, region, database and scope values.

Verify the active gcloud account and project.

Do not reuse Rental Assistant environment configuration
for other Altruistic Development applications.

## Production deployment

1. Capture source commit and confirm clean working tree.
2. Prepare and validate release artifacts.
3. Execute relevant regression tests.
4. Capture active service, job and IAM configuration.
5. Verify immutable image and runtime identity.
6. Prepare a rollback procedure before activation.
7. Create a zero-traffic candidate revision when applicable.
8. Verify exact approved configuration differences.
9. Obtain explicit approval for consequential activation.
10. Promote the approved immutable revision.
11. Verify canonical URLs, traffic and protected boundaries.
12. Record final operational evidence.

Do not use tagged URLs for browser mutation acceptance
unless the application's origin policy explicitly permits them.

Check /health, not /healthz.

Cloud Run buildpack jobs must use the verified launcher
and argument separator where required.

Do not assume all gcloud resource types accept the same
IAM command arguments.

## Administrative database changes

Require exact scope and database verification.

Preview every proposed mutation.

Verify ownership, versions and dependencies.

Check historical audit references before creating
a synthetic fixture with deterministic identifiers.

Never delete historical audits merely because their entity
identifier matches a newly created test record.

Preserve shared rate limits and anonymized request records.

Use atomic version-guarded commits for approved changes.

Stop on unexpected dependencies or concurrent modifications.

## Authentication acceptance

Use an owner-controlled test identity.

Start browser security tests with a clean session.

Avoid logging credentials, session cookies, email links
or raw authentication request payloads.

Distinguish worker processing from successful email delivery.

Never claim browser compatibility that was not demonstrated.

## Interactive scripts

Disable shell tracing when processing sensitive values.

Collect interactive input through Bash before invoking
Python programs supplied through a heredoc.

Never use Python input() when stdin contains the program.

Persist checkpoints before long-running cloud operations.

On disconnect, inspect existing operations before retrying.

## Rollback limitations

Configuration rollback does not undo completed business
transactions, emails, record mutations or active executions.

Provide explicit compensating procedures when required.

## Human oversight

Rental approval, application decisions, lease execution,
payments and appointment association remain controlled
by authorized humans.

Do not activate general outbound communication or
automatic identity merging as part of routine releases.
