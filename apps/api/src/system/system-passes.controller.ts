import { Controller, Get, Param, UseGuards } from "@nestjs/common";
import { McomApiKeyGuard } from "./mcom-api-key.guard.js";
import { SystemPassesService } from "./system-passes.service.js";

/**
 * MCOM Solutions access-pass connector. Lives under
 * `/api/v1/system/access-pass-plans` because that is the URL registered in the
 * Central Hub Console app metadata.
 */
@Controller("v1/system/access-pass-plans")
@UseGuards(McomApiKeyGuard)
export class SystemPassesController {
  constructor(private readonly passes: SystemPassesService) {}

  @Get()
  findAll() {
    return this.passes.findAll();
  }

  @Get(":id")
  findOne(@Param("id") id: string) {
    return this.passes.findOne(id);
  }
}
