import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { BusinessModule } from "../business/business.module.js";
import { PaymentsModule } from "../payments/payments.module.js";
import { AccessPassesController } from "./access-passes.controller.js";
import { AccessPassesService } from "./access-passes.service.js";
import { AdminAccessPassesController } from "./admin-access-passes.controller.js";
import { AdminAccessPassesService } from "./admin-access-passes.service.js";
import { PassEmailService } from "./pass-email.service.js";
import { PassEmailWorker } from "./pass-email.worker.js";
import { PassExpiryService } from "./pass-expiry.service.js";

@Module({
  imports: [AuthModule, BusinessModule, PaymentsModule],
  controllers: [AccessPassesController, AdminAccessPassesController],
  providers: [
    AccessPassesService,
    AdminAccessPassesService,
    PassEmailService,
    PassEmailWorker,
    PassExpiryService,
  ],
  exports: [AccessPassesService],
})
export class AccessPassesModule {}
