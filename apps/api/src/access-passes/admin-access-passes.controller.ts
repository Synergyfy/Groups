import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import type { SessionUser } from "../auth/auth.types.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { AdminOnly } from "../admin/admin-only.decorator.js";
import { AdminAccessPassesService } from "./admin-access-passes.service.js";
import {
  CreatePassPlanDto,
  GeneratePassCodesDto,
  GrantPassDto,
  PassListQueryDto,
  RevokePassGrantDto,
  UpdatePassCodeDto,
  UpdatePassPlanDto,
} from "./dto/access-pass.dto.js";

@Controller("access-passes/admin")
@AdminOnly()
export class AdminAccessPassesController {
  constructor(private readonly admin: AdminAccessPassesService) {}

  // Plans
  @Get("plans")
  listPlans() {
    return this.admin.listPlans();
  }

  @Post("plans")
  createPlan(
    @Body() dto: CreatePassPlanDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.createPlan(dto, user);
  }

  @Patch("plans/:id")
  updatePlan(
    @Param("id") id: string,
    @Body() dto: UpdatePassPlanDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.updatePlan(id, dto, user);
  }

  @Delete("plans/:id")
  deactivatePlan(
    @Param("id") id: string,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.deactivatePlan(id, user);
  }

  // Codes
  @Get("codes")
  listCodes(@Query() query: PassListQueryDto) {
    return this.admin.listCodes(query);
  }

  @Post("codes")
  generateCodes(
    @Body() dto: GeneratePassCodesDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.generateCodes(dto, user);
  }

  @Patch("codes/:id")
  updateCode(
    @Param("id") id: string,
    @Body() dto: UpdatePassCodeDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.updateCode(id, dto, user);
  }

  @Delete("codes/:id")
  revokeCode(
    @Param("id") id: string,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.revokeCode(id, user);
  }

  @Post("codes/:id/resend")
  resendCode(
    @Param("id") id: string,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.resendCode(id, user);
  }

  // Grants
  @Get("grants")
  listGrants(@Query() query: PassListQueryDto) {
    return this.admin.listGrants(query);
  }

  @Post("grants")
  grant(@Body() dto: GrantPassDto, @CurrentUser() user: SessionUser) {
    return this.admin.grant(dto, user);
  }

  @Post("grants/:id/revoke")
  revokeGrant(
    @Param("id") id: string,
    @Body() dto: RevokePassGrantDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.admin.revokeGrant(id, dto, user);
  }

  @Get("businesses")
  businesses(@Query("search") search?: string) {
    return this.admin.searchBusinesses(search);
  }

  // Reporting
  @Get("stats")
  stats() {
    return this.admin.stats();
  }

  @Get("emails")
  emails() {
    return this.admin.listEmails();
  }
}
