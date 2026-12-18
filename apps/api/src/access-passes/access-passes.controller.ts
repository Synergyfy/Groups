import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
} from "@nestjs/common";
import type { SessionUser } from "../auth/auth.types.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { AllowLockedBusinessAccess } from "../business/business-access.decorator.js";
import { BusinessOnly } from "../business/business-only.decorator.js";
import { RequireDashboardPage } from "../dashboard-access/require-dashboard-page.decorator.js";
import { AccessPassesService } from "./access-passes.service.js";
import {
  ConfirmPassPurchaseDto,
  PurchasePassDto,
  RedeemPassCodeDto,
} from "./dto/access-pass.dto.js";

/**
 * Business-facing access-pass routes. Locked businesses must still reach these
 * so they can buy a pass or redeem a code instead of a plan.
 */
@Controller("access-passes")
@BusinessOnly()
@AllowLockedBusinessAccess()
@RequireDashboardPage("business.access-passes")
export class AccessPassesController {
  constructor(private readonly passes: AccessPassesService) {}

  @Get("plans")
  plans(@CurrentUser() user: SessionUser) {
    return this.passes.listPlans(user);
  }

  @Get("schema")
  schema() {
    return this.passes.schema();
  }

  @Get("me")
  me(@CurrentUser() user: SessionUser) {
    return this.passes.me(user);
  }

  @Get("usage")
  usage(@CurrentUser() user: SessionUser) {
    return this.passes.usage(user);
  }

  @Post("refresh")
  @HttpCode(200)
  refresh(@CurrentUser() user: SessionUser) {
    return this.passes.refresh(user);
  }

  @Post("purchase/initiate")
  initiate(
    @Body() dto: PurchasePassDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.passes.initiatePurchase(user, dto);
  }

  @Post("purchase/confirm")
  @HttpCode(200)
  confirm(
    @Body() dto: ConfirmPassPurchaseDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.passes.confirmPurchase(user, dto.paymentId);
  }

  @Post("redeem")
  @HttpCode(200)
  redeem(
    @Body() dto: RedeemPassCodeDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.passes.redeem(user, dto);
  }
}
