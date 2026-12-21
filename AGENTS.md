# Development rules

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
