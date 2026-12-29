import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "../src/app.module.js";

// Nest constructs PrismaService while building the app; document generation does not connect.
process.env.DATABASE_URL ??= "postgresql://openapi:openapi@127.0.0.1:1/openapi";

const app = await NestFactory.create(AppModule, { logger: false, bodyParser: false });
const document = SwaggerModule.createDocument(app, new DocumentBuilder()
  .setTitle("API do Obsidian Sync")
  .setDescription("API auto-hospedada para parear dispositivos e descobrir Vaults pessoais.")
  .setVersion("0.1.0")
  .addBearerAuth({ type: "http", scheme: "bearer", bearerFormat: "opaque" }, "device-token")
  .addBasicAuth({ type: "http", scheme: "basic" }, "pairing-admin")
  .build());

const expected = [
  { path: "/health/live", method: "get", authenticated: false, success: 200, errors: [] },
  { path: "/health/ready", method: "get", authenticated: false, success: 200, errors: [500] },
  { path: "/v1/devices/pair", method: "post", authenticated: false, success: 201, errors: [400, 401, 500], body: true },
  { path: "/v1/devices/refresh", method: "post", authenticated: false, success: 201, errors: [400, 401, 500], body: true },
  { path: "/v1/devices/upgrade", method: "post", authenticated: true, success: 201, errors: [400, 401, 500], body: true },
  { path: "/v1/admin/pairing-codes", method: "post", authenticated: false, success: 201, errors: [401, 429, 500], adminAuthenticated: true },
  { path: "/v1/vaults", method: "get", authenticated: true, success: 200, errors: [401, 500] },
  { path: "/v1/vaults", method: "post", authenticated: true, success: 201, errors: [400, 401, 409, 500], body: true },
  { path: "/v1/vaults/{vaultId}/notes/push", method: "post", authenticated: true, success: 201, errors: [400, 401, 404, 409, 413, 500], body: true, vaultId: true },
  { path: "/v1/vaults/{vaultId}/notes/pull", method: "get", authenticated: true, success: 200, errors: [400, 401, 404, 500], vaultId: true, afterCursor: true },
  { path: "/v1/vaults/{vaultId}/notes/files/push", method: "post", authenticated: true, success: 201, errors: [400, 401, 404, 409, 413, 500], body: true, bodyContentType: "application/octet-stream", vaultId: true },
  { path: "/v1/vaults/{vaultId}/notes/files/{noteId}/content", method: "get", authenticated: true, success: 200, errors: [400, 401, 404, 409, 500], responseContentType: "application/octet-stream", vaultId: true, noteId: true, version: true },
] as const;

const expectedKeys = expected.map(({ path, method }) => `${method.toUpperCase()} ${path}`).sort();
const implementedKeys = Object.entries(document.paths).flatMap(([path, pathItem]) =>
  Object.entries(pathItem ?? {})
    .filter(([method, operation]) => ["get", "post", "put", "patch", "delete", "options", "head"].includes(method) && Boolean(operation))
    .map(([method]) => `${method.toUpperCase()} ${path}`),
).sort();
if (JSON.stringify(implementedKeys) !== JSON.stringify(expectedKeys)) {
  throw new Error(`OpenAPI route inventory mismatch. Expected ${expectedKeys.join(", ")}; found ${implementedKeys.join(", ")}`);
}

for (const route of expected) {
  const { path, method, authenticated } = route;
  const operation = document.paths[path]?.[method];
  if (!operation) throw new Error(`OpenAPI is missing ${method.toUpperCase()} ${path}`);
  const hasDeviceAuth = operation.security?.some((scheme) => "device-token" in scheme) ?? false;
  if (hasDeviceAuth !== authenticated) throw new Error(`Unexpected device-token security on ${method.toUpperCase()} ${path}`);
  if ("adminAuthenticated" in route && route.adminAuthenticated && !operation.security?.some((scheme) => "pairing-admin" in scheme)) {
    throw new Error(`OpenAPI is missing pairing-admin security on ${method.toUpperCase()} ${path}`);
  }
  if (!operation.tags?.length) throw new Error(`OpenAPI is missing a tag on ${method.toUpperCase()} ${path}`);
  if (!operation.summary?.trim()) throw new Error(`OpenAPI is missing a summary on ${method.toUpperCase()} ${path}`);

  const success = operation.responses?.[String(route.success)];
  const successResponse = success && "$ref" in success ? undefined : success;
  const responseContentType = "responseContentType" in route ? route.responseContentType : "application/json";
  if (!successResponse?.content?.[responseContentType]?.schema && !successResponse?.content?.["*/*"]?.schema) {
    throw new Error(`OpenAPI is missing the JSON response schema for ${method.toUpperCase()} ${path} (${route.success})`);
  }
  for (const status of route.errors) {
    if (!operation.responses?.[String(status)]) {
      throw new Error(`OpenAPI is missing expected HTTP ${status} on ${method.toUpperCase()} ${path}`);
    }
  }
  if ("body" in route && route.body) {
    const requestBody = operation.requestBody && "$ref" in operation.requestBody ? undefined : operation.requestBody;
    const bodyContentType = "bodyContentType" in route ? route.bodyContentType : "application/json";
    if (!requestBody?.content?.[bodyContentType]?.schema) {
      throw new Error(`OpenAPI is missing the JSON request body schema on ${method.toUpperCase()} ${path}`);
    }
  }
  if ("vaultId" in route && route.vaultId && !operation.parameters?.some((parameter) => !("$ref" in parameter) && parameter.in === "path" && parameter.name === "vaultId")) {
    throw new Error(`OpenAPI is missing the vaultId path parameter on ${method.toUpperCase()} ${path}`);
  }
  if ("afterCursor" in route && route.afterCursor && !operation.parameters?.some((parameter) => !("$ref" in parameter) && parameter.in === "query" && parameter.name === "afterCursor")) {
    throw new Error(`OpenAPI is missing the afterCursor query parameter on ${method.toUpperCase()} ${path}`);
  }
  if ("noteId" in route && route.noteId && !operation.parameters?.some((parameter) => !("$ref" in parameter) && parameter.in === "path" && parameter.name === "noteId")) {
    throw new Error(`OpenAPI is missing the noteId path parameter on ${method.toUpperCase()} ${path}`);
  }
  if ("version" in route && route.version && !operation.parameters?.some((parameter) => !("$ref" in parameter) && parameter.in === "query" && parameter.name === "version")) {
    throw new Error(`OpenAPI is missing the version query parameter on ${method.toUpperCase()} ${path}`);
  }
}

for (const [schemaName, schema] of Object.entries(document.components?.schemas ?? {})) {
  const properties = (schema as { properties?: Record<string, { description?: string; example?: unknown }> }).properties ?? {};
  for (const [propertyName, property] of Object.entries(properties)) {
    if (!property.description?.trim()) throw new Error(`OpenAPI schema ${schemaName}.${propertyName} is missing a field description`);
    if (!("example" in property)) throw new Error(`OpenAPI schema ${schemaName}.${propertyName} is missing a field example`);
  }
}

if (!document.components?.securitySchemes?.["device-token"]) throw new Error("OpenAPI is missing the device-token security scheme");
if (!document.components?.securitySchemes?.["pairing-admin"]) throw new Error("OpenAPI is missing the pairing-admin security scheme");
console.log(JSON.stringify({ paths: Object.keys(document.paths), securitySchemes: Object.keys(document.components.securitySchemes) }, null, 2));
await app.close();
