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
import type { SessionUser } from "../../auth/auth.types.js";
import { RequireDashboardPage } from "../../dashboard-access/require-dashboard-page.decorator.js";
import { CurrentUser } from "../../auth/current-user.decorator.js";
import { BusinessOnly } from "../business-only.decorator.js";
import { BusinessContextService } from "../business-context.service.js";
import {
  BusinessGroupQueryDto,
  CreateBusinessGroupDto,
  CreateGroupActivityDto,
  InviteMembersDto,
  UpdateBusinessGroupDto,
} from "../dto/business.dto.js";
import { BusinessGroupsService } from "./business-groups.service.js";

@Controller("business/groups")
@BusinessOnly()
export class BusinessGroupsController {
  constructor(
    private readonly groups: BusinessGroupsService,
    private readonly context: BusinessContextService,
  ) {}

  @Get("dashboard")
  @RequireDashboardPage("business.groups.overview")
  async dashboard(@CurrentUser() user: SessionUser) {
    return this.groups.getDashboard(await this.context.resolve(user));
  }

  @Get("mine")
  @RequireDashboardPage("business.groups.mine")
  async mine(@CurrentUser() user: SessionUser) {
    return this.groups.getMineSections(await this.context.resolve(user));
  }

  @Get("mine/:section")
  @RequireDashboardPage("business.groups.mine")
  async mineSection(
    @Param("section") section: string,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.getMineSection(
      await this.context.resolve(user),
      section,
    );
  }

  @Get("explore")
  @RequireDashboardPage("business.groups.explore")
  async explore(
    @Query() query: BusinessGroupQueryDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.explore(await this.context.resolve(user), query);
  }

  @Get("network")
  @RequireDashboardPage("business.groups.network")
  async network(@CurrentUser() user: SessionUser) {
    return this.groups.getNetwork(await this.context.resolve(user));
  }

  @Post()
  @RequireDashboardPage("business.groups.create")
  async create(
    @Body() dto: CreateBusinessGroupDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.create(await this.context.resolve(user), dto);
  }

  @Get(":id")
  @RequireDashboardPage("business.groups.detail")
  async findOne(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.groups.getGroup(await this.context.resolve(user), id);
  }

  @Patch(":id")
  @RequireDashboardPage("business.groups.detail.settings")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdateBusinessGroupDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.update(await this.context.resolve(user), id, dto);
  }

  @Post(":id/join")
  async join(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.groups.join(await this.context.resolve(user), id);
  }

  @Post(":id/leave")
  async leave(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.groups.leave(await this.context.resolve(user), id);
  }

  @Get(":id/members")
  @RequireDashboardPage("business.groups.detail")
  async members(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.groups.getMembers(await this.context.resolve(user), id);
  }

  @Delete(":id/members/:memberId")
  @RequireDashboardPage("business.groups.detail.members")
  async removeMember(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("memberId") memberId: string,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.removeMember(
      await this.context.resolve(user),
      id,
      memberId,
    );
  }

  @Get(":id/activity")
  @RequireDashboardPage("business.groups.detail.activity")
  async activity(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.groups.getActivity(await this.context.resolve(user), id);
  }

  @Post(":id/activity")
  @RequireDashboardPage("business.groups.detail.activity")
  async postActivity(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: CreateGroupActivityDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.postActivity(await this.context.resolve(user), id, dto);
  }

  @Get(":id/invitations")
  @RequireDashboardPage("business.groups.detail.invitations")
  async invitations(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: SessionUser) {
    return this.groups.getGroupInvitations(
      await this.context.resolve(user),
      id,
    );
  }

  @Post(":id/invitations")
  @RequireDashboardPage("business.groups.detail.invitations")
  async invite(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: InviteMembersDto,
    @CurrentUser() user: SessionUser,
  ) {
    return this.groups.invite(await this.context.resolve(user), id, dto);
  }
}
