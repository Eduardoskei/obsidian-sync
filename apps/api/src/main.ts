import "dotenv/config";
import "reflect-metadata";
import { json, raw } from "express";
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module.js";
import { assertDeviceTokenResponseKeyConfigured } from "./pairing/pairing.service.js";

async function bootstrap(): Promise<void> {
  assertDeviceTokenResponseKeyConfigured();
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  // Leave room for JSON escaping while the service enforces the 2 MiB UTF-8 content limit.
  app.use(raw({ type: "application/octet-stream", limit: "50mb" }));
  app.use(json({ limit: "13mb", strict: true }));
  app.enableCors({ origin: true, methods: ["GET", "POST", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization"] });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));

  const openApiConfig = new DocumentBuilder()
    .setTitle("API do Obsidian Sync")
    .setDescription("API auto-hospedada para parear dispositivos e descobrir Vaults pessoais.")
    .setVersion("0.1.0")
    .addBearerAuth({ type: "http", scheme: "bearer", bearerFormat: "opaque" }, "device-token")
    .addBasicAuth({ type: "http", scheme: "basic" }, "pairing-admin")
    .build();
  const openApiDocument = SwaggerModule.createDocument(app, openApiConfig);
  SwaggerModule.setup("docs", app, openApiDocument);

  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 3000), "0.0.0.0");
}

void bootstrap();
