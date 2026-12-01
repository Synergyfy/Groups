import { Module } from "@nestjs/common";
import { McomApiKeyGuard } from "./mcom-api-key.guard.js";
import { SystemPassesController } from "./system-passes.controller.js";
import { SystemPassesService } from "./system-passes.service.js";
import { SystemPlansController } from "./system-plans.controller.js";
import { SystemPlansService } from "./system-plans.service.js";

@Module({
  controllers: [SystemPlansController, SystemPassesController],
  providers: [SystemPlansService, SystemPassesService, McomApiKeyGuard],
})
export class SystemModule {}
