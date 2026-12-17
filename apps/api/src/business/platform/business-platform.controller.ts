import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Response } from "express";
import type { SessionUser } from "../../auth/auth.types.js";
import { RequireDashboardPage } from "../../dashboard-access/require-dashboard-page.decorator.js";
import { CurrentUser } from "../../auth/current-user.decorator.js";
import { centralProfileConflict } from "../../mcom/central-profile.js";
import { AllowLockedBusinessAccess } from "../business-access.decorator.js";
import { BusinessOnly } from "../business-only.decorator.js";
import { BusinessContextService } from "../business-context.service.js";
import { BusinessMediaService } from "../business.media.js";
import {
  ActivatePlanDto,
  BusinessCampaignsQueryDto,
  BusinessDirectoryQueryDto,
  BusinessRewardsQueryDto,
  SelectPlanAccessSourceDto,
} from "../dto/business.dto.js";
import { BusinessPlatformService } from "./business-platform.service.js";

@Controller("business")
@BusinessOnly()
export class BusinessAccountController {
  constructor(
    private readonly platform: BusinessPlatformService,
    private readonly context: BusinessContextService,
    private readonly appConfig: ConfigService,
  ) {}

  @Get("overview")
  @RequireDashboardPage("business.groups.overview")
  async overview(@CurrentUser() user: SessionUser) {
    return this.platform.getOverview(await this.context.resolve(user));
  }

  @Get("profile")
  @AllowLockedBusinessAccess()
  @RequireDashboardPage("business.settings")
  async profile(@CurrentUser() user: SessionUser) {
    return this.platform.getProfile(await this.context.resolve(user));
  }

  /**
   * Business identity and location are owned by Central Hub. Keep the route as
   * an explicit 409 for older clients instead of silently accepting edits that
   * the next Central Hub sync would overwrite.
   */
  @Patch("profile")
  @RequireDashboardPage("business.settings")
  updateProfile() {
    throw centralProfileConflict(this.appConfig, "business");
  }

  @Get("config")
  @AllowLockedBusinessAccess()
  async config(@CurrentUser() user: SessionUser) {
    return this.platform.getConfig(await this.context.resolve(user));
  }

  @Get("plan")
  @AllowLockedBusinessAccess()
  @RequireDashboardPage("business.plan")
  async plan(@CurrentUser() user: SessionUser) {
    return this.platform.getPlan(await this.context.resolve(user));
  }

  @Post("plan/activate")
  @AllowLockedBusinessAccess()
  @RequireDashboardPage("business.plan")
  async activatePlan(
    @Body() dto: ActivatePlanDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.platform.activatePlan(
      await this.context.resolve(user),
      dto,
    );
  }

  @Post("plan/access-source")
  @AllowLockedBusinessAccess()
  @RequireDashboardPage("business.plan")
  async selectAccessSource(
    @Body() dto: SelectPlanAccessSourceDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.platform.selectAccessSource(
      await this.context.resolve(user),
      dto,
    );
  }

  @Get("journey")
  @AllowLockedBusinessAccess()
  @RequireDashboardPage("business.journey")
  async journey(@CurrentUser() user: SessionUser) {
    return this.platform.getJourney(await this.context.resolve(user));
  }
}

@Controller("business")
@BusinessOnly()
export class BusinessPlatformController {
  constructor(
    private readonly platform: BusinessPlatformService,
    private readonly context: BusinessContextService,
    private readonly mediaService: BusinessMediaService,
  ) {}

  @Get("directory")
  async directory(
    @Query() query: BusinessDirectoryQueryDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.platform.getDirectory(
      await this.context.resolve(user),
      query,
    );
  }

  @Get("locations")
  async locations(@CurrentUser() user: SessionUser) {
    return this.platform.getLocations(await this.context.resolve(user));
  }

  @Get("locations/boroughs/:boroughId")
  async locationBorough(@Param("boroughId") boroughId: string) {
    return this.platform.getLocationBorough(boroughId);
  }

  @Get("programmes")
  async programmes(@CurrentUser() user: SessionUser) {
    return this.platform.getProgrammes(await this.context.resolve(user));
  }

  @Get("campaigns")
  async campaigns(
    @Query() query: BusinessCampaignsQueryDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.platform.getCampaigns(
      await this.context.resolve(user),
      query,
    );
  }

  @Get("rewards")
  async rewards(
    @Query() query: BusinessRewardsQueryDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.platform.getRewards(await this.context.resolve(user), query);
  }

  @Post("rewards/:id/claim")
  async claimReward(
    @Param("id", ParseUUIDPipe) id: string,
    @CurrentUser() user: SessionUser,
  ) {
    return this.platform.claimReward(await this.context.resolve(user), id);
  }

  @Get("community")
  @RequireDashboardPage("business.community")
  async community(@CurrentUser() user: SessionUser) {
    return this.platform.getCommunity(await this.context.resolve(user));
  }

  @Get("location")
  @RequireDashboardPage("business.location")
  async location(@CurrentUser() user: SessionUser) {
    return this.platform.getLocation(await this.context.resolve(user));
  }

  /**
   * Proxy for Central Hub member logos. The browser cannot load them
   * directly — Central Hub serves them privately — so the bytes travel
   * through this app instead.
   */
  @Get("media")
  async media(@Query("url") url: string, @Res() response: Response) {
    const media = await this.mediaService.fetch(url);
    response.setHeader("Content-Type", media.contentType);
    response.setHeader("Cache-Control", "private, max-age=300");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.send(media.body);
  }
}
