import { Module } from "@nestjs/common";
import { PrismaModule } from "./prisma/prisma.module.js";
import { HealthController } from "./health/health.controller.js";
import { PairingController } from "./pairing/pairing.controller.js";
import { PairingService } from "./pairing/pairing.service.js";
import { AdminPairingController } from "./pairing/admin-pairing.controller.js";
import { PairingAdminAuthGuard } from "./pairing/pairing-admin-auth.guard.js";
import { DeviceAuthGuard } from "./devices/device-auth.guard.js";
import { VaultsController } from "./vaults/vaults.controller.js";
import { NotesController } from "./notes/notes.controller.js";
import { NotesService } from "./notes/notes.service.js";

@Module({
  imports: [PrismaModule],
  controllers: [HealthController, PairingController, AdminPairingController, VaultsController, NotesController],
  providers: [PairingService, PairingAdminAuthGuard, DeviceAuthGuard, NotesService],
})
export class AppModule {}
