# Development rules

## Git workflow

- Before editing files, check the current branch with `git branch --show-current`.
- Start every feature, fix, or documentation change on a new short-lived branch
  based on the local `development` branch. Do not make changes or commits
  directly on `development`.
- Keep all Git work local. Commit changes on their short-lived branch, but never
  push a branch to a remote or open a pull request.

## HTTP API documentation

- Every HTTP route must be documented in the generated OpenAPI document served
  by Swagger. Do not add or change a route without updating its Swagger
  metadata and DTO schemas in the same change.
- Document each route's tag, summary, behavior, authentication requirement,
  request body/parameters, success status and response schema, and every
  expected error status.
- Add examples and field descriptions to request and response DTO properties.
- Verify that the generated OpenAPI JSON includes every implemented route and
  the intended security scheme whenever routes are added or changed.
