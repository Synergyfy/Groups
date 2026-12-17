import { Global, Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import {
  AdminDashboardAccessController,
  DashboardAccessController,
} from "./dashboard-access.controller.js";
import { DashboardPageAccessGuard } from "./dashboard-access.guard.js";
import { DashboardAccessService } from "./dashboard-access.service.js";

@Global()
@Module({
  imports: [AuthModule],
  controllers: [DashboardAccessController, AdminDashboardAccessController],
  providers: [DashboardAccessService, DashboardPageAccessGuard],
  exports: [DashboardAccessService, DashboardPageAccessGuard],
})
export class DashboardAccessModule {}
