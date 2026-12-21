import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "../src/app.module.js";

// Nest constructs PrismaService while building the app; document generation does not connect.
process.env.DATABASE_URL ??= "postgresql://openapi:openapi@127.0.0.1:1/openapi";

const app = await NestFactory.create(AppModule, { logger: false, bodyParser: false });
const document = SwaggerModule.createDocument(app, new DocumentBuilder()
  .setTitle("Obsidian Sync API")
  .setVersion("0.1.0")
  .addBearerAuth({ type: "http", scheme: "bearer", bearerFormat: "opaque" }, "device-token")
  .build());

const expected = [
  ["/health/live", "get", false],
  ["/health/ready", "get", false],
  ["/v1/devices/pair", "post", false],
  ["/v1/vaults", "get", true],
  ["/v1/vaults", "post", true],
  ["/v1/vaults/{vaultId}/notes/push", "post", true],
  ["/v1/vaults/{vaultId}/notes/pull", "get", true],
] as const;

for (const [path, method, authenticated] of expected) {
  const operation = document.paths[path]?.[method];
  if (!operation) throw new Error(`OpenAPI is missing ${method.toUpperCase()} ${path}`);
  const hasDeviceAuth = operation.security?.some((scheme) => "device-token" in scheme) ?? false;
  if (hasDeviceAuth !== authenticated) throw new Error(`Unexpected device-token security on ${method.toUpperCase()} ${path}`);
}

if (!document.components?.securitySchemes?.["device-token"]) throw new Error("OpenAPI is missing the device-token security scheme");
console.log(JSON.stringify({ paths: Object.keys(document.paths), securitySchemes: Object.keys(document.components.securitySchemes) }, null, 2));
await app.close();
