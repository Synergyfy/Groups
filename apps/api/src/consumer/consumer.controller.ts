import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { SessionUser } from "../auth/auth.types.js";
import { RequireDashboardPage } from "../dashboard-access/require-dashboard-page.decorator.js";
import { CurrentUser } from "../auth/current-user.decorator.js";
import { centralProfileConflict } from "../mcom/central-profile.js";
import { ConsumerOnly } from "./consumer-only.decorator.js";
import { ConsumerService } from "./consumer.service.js";
import { UpdateConsumerPreferencesDto } from "./dto/consumer.dto.js";

@Controller("consumer")
@ConsumerOnly()
export class ConsumerController {
  constructor(
    private readonly consumer: ConsumerService,
    private readonly config: ConfigService,
  ) {}

  @Get("profile")
  @RequireDashboardPage("consumer.account")
  profile(@CurrentUser() user: SessionUser) {
    return this.consumer.profile(user);
  }

  /**
   * Identity data is owned by Central Hub. Kept as an explicit 409 so older
   * clients get a clear "edit in Central Hub" instruction instead of a 404.
   */
  @Patch("profile")
  @RequireDashboardPage("consumer.account")
  updateProfile() {
    throw centralProfileConflict(this.config, "consumer");
  }

  /** Local-only communication preferences (not part of the Central profile). */
  @Patch("preferences")
  @RequireDashboardPage("consumer.account")
  updatePreferences(
    @CurrentUser() user: SessionUser,
    @Body() dto: UpdateConsumerPreferencesDto,
  ) {
    return this.consumer.updatePreferences(user, dto);
  }

  @Get("dashboard")
  @RequireDashboardPage("consumer.home")
  dashboard(@CurrentUser() user: SessionUser) {
    return this.consumer.dashboard(user);
  }

  @Get("groups")
  @RequireDashboardPage("consumer.my-groups")
  groups(@CurrentUser() user: SessionUser) {
    return this.consumer.groups(user);
  }

  @Get("groups/explore")
  @RequireDashboardPage("consumer.discover")
  explore(@Query("city") city?: string, @Query("search") search?: string) {
    return this.consumer.discover(city, search);
  }

  @Get("groups/:id")
  @RequireDashboardPage("consumer.groups.detail")
  group(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.consumer.group(user, id);
  }

  @Get("groups/:id/activity")
  @RequireDashboardPage("consumer.groups.detail")
  groupActivity(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.consumer.groupActivity(user, id);
  }

  @Get("circles")
  @RequireDashboardPage("consumer.circles.detail")
  circles(@CurrentUser() user: SessionUser) {
    return this.consumer.circles(user);
  }

  @Get("circles/:id")
  @RequireDashboardPage("consumer.circles.detail")
  circle(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.consumer.circle(user, id);
  }

  @Patch("groups/:id/join")
  join(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.consumer.join(user, id);
  }

  @Delete("groups/:id/leave")
  leave(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.consumer.leave(user, id);
  }

  @Post("groups/:id/activity")
  @RequireDashboardPage("consumer.groups.detail")
  postActivity(
    @CurrentUser() user: SessionUser,
    @Param("id", ParseUUIDPipe) id: string,
    @Body("message") message: string,
  ) {
    return this.consumer.postActivity(user, id, message);
  }

  @Get("invitations")
  @RequireDashboardPage("consumer.invitations")
  invitations(
    @CurrentUser() user: SessionUser,
    @Query("status") status?: string,
  ) {
    return this.consumer.invitations(user, status);
  }

  @Get("invitations/:id")
  @RequireDashboardPage("consumer.invitations.detail")
  invitation(
    @CurrentUser() user: SessionUser,
    @Param("id") id: string,
  ) {
    return this.consumer.invitation(user, id);
  }

  @Patch("invitations/:id/respond")
  respondInvitation(
    @CurrentUser() user: SessionUser,
    @Param("id") id: string,
    @Body("accept") accept: boolean,
  ) {
    return this.consumer.respondInvitation(user, id, accept === true);
  }
}
