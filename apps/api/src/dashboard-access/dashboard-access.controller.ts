import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Put,
  Query,
  UseGuards,
} from "@nestjs/common";
import type { SessionUser } from "../auth/auth.types.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { JwtAuthGuard } from "../auth/jwt-auth.guard.js";
import { AdminOnly } from "../admin/admin-only.decorator.js";
import { DashboardAccessService } from "./dashboard-access.service.js";
import {
  DashboardAccessAuditQueryDto,
  DashboardAccessPreviewDto,
  DashboardAccessSaveDto,
  PreviewTokenVerifyDto,
} from "./dto/dashboard-access.dto.js";

@Controller("dashboard-access")
export class DashboardAccessController {
  constructor(private readonly dashboardAccess: DashboardAccessService) {}

  @Get("me")
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: SessionUser) {
    return this.dashboardAccess.getSurfaceSnapshotForUser(user);
  }

  /**
   * Public preview-token verification. Only short-lived preview-scoped tokens
   * signed with the derived preview secret are accepted; normal session
   * tokens are rejected.
   */
  @Post("preview/verify")
  @HttpCode(HttpStatus.OK)
  verifyPreview(@Body() dto: PreviewTokenVerifyDto) {
    return this.dashboardAccess.verifyPreviewToken(dto.token);
  }
}

@Controller("admin/dashboard-access")
@AdminOnly()
export class AdminDashboardAccessController {
  constructor(private readonly dashboardAccess: DashboardAccessService) {}

  @Get()
  get() {
    return this.dashboardAccess.getAdminSnapshot();
  }

  @Post("preview")
  @HttpCode(HttpStatus.OK)
  preview(@Body() dto: DashboardAccessPreviewDto) {
    return this.dashboardAccess.preview(dto.changes);
  }

  @Put()
  save(
    @Body() dto: DashboardAccessSaveDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.dashboardAccess.save(dto, user);
  }

  @Get("audit")
  audit(@Query() query: DashboardAccessAuditQueryDto) {
    return this.dashboardAccess.getAudit(query);
  }

  @Post("preview-token")
  @HttpCode(HttpStatus.OK)
  previewToken(@CurrentUser() user: SessionUser) {
    return this.dashboardAccess.mintPreviewToken(user);
  }
}
