import { Injectable, Logger, OnModuleInit } from "@nestjs/common";
import { Cron, CronExpression } from "@nestjs/schedule";
import { Prisma } from "../generated/prisma/client.js";
import { PrismaService } from "../prisma/prisma.service.js";

/**
 * Hourly cleanup of expired grants, codes and stale pass projections.
 * Access checks always test `expiresAt` at read time, so this is housekeeping,
 * not the source of truth.
 */
@Injectable()
export class PassExpiryService implements OnModuleInit {
  private readonly logger = new Logger(PassExpiryService.name);

  constructor(private readonly prisma: PrismaService) {}

  async onModuleInit() {
    // Catch up on anything that expired while the API was down.
    await this.sweep().catch((error) => {
      this.logger.warn(
        `Initial access-pass sweep failed: ${
          error instanceof Error ? error.message : "unknown error"
        }`,
      );
    });
  }

  @Cron(CronExpression.EVERY_HOUR)
  async sweep() {
    const now = new Date();
    const [grants, codes] = await this.prisma.$transaction([
      this.prisma.passGrant.updateMany({
        where: { status: "ACTIVE", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      }),
      this.prisma.passCode.updateMany({
        where: { status: "ACTIVE", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      }),
    ]);

    const projections = await this.prisma.businessPlan.updateMany({
      where: {
        accessSource: "access_pass",
        accessExpiresAt: { lte: now },
      },
      data: {
        activePassGrantId: null,
        passAccess: Prisma.JsonNull,
      },
    });

    if (grants.count || codes.count || projections.count) {
      this.logger.log(
        `Access-pass sweep: ${grants.count} grant(s), ${codes.count} code(s), ${projections.count} projection(s) expired`,
      );
    }
  }
}
