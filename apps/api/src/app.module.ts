import { Module } from "@nestjs/common";
import { PrismaModule } from "./prisma/prisma.module.js";
import { HealthController } from "./health/health.controller.js";
import { PairingController } from "./pairing/pairing.controller.js";
import { PairingService } from "./pairing/pairing.service.js";
import { DeviceAuthGuard } from "./devices/device-auth.guard.js";
import { VaultsController } from "./vaults/vaults.controller.js";

@Module({
  imports: [PrismaModule],
  controllers: [HealthController, PairingController, VaultsController],
  providers: [PairingService, DeviceAuthGuard],
})
export class AppModule {}
