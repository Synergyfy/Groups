import { Injectable, NotFoundException } from "@nestjs/common";
import { fromMinorPence } from "../common/money.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
import type { PassPlan } from "../generated/prisma/client.js";
import { passConfigView } from "../access-passes/pass-config.js";
import { PrismaService } from "../prisma/prisma.service.js";
import type { ExternalPassPlanView } from "./dto/system-pass.dto.js";

/**
 * MCOM Solutions access-pass catalogue connector.
 *
 * Central Hub reads this through the URL registered in Console
 * (`metadata.accessPassPlansEndpoint`) and uses the returned `id` as
 * `AccessPlanAppBundle.externalPlanId`. Only purchasable, non-hidden products
 * are published; Central snapshots created from unknown upstream passes stay
 * private.
 */
@Injectable()
export class SystemPassesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(): Promise<ExternalPassPlanView[]> {
    const plans = await this.prisma.passPlan.findMany({
      where: { isActive: true, hidden: false },
      orderBy: [{ name: "asc" }],
    });
    return plans.map((plan) => this.toExternalPass(plan));
  }

  async findOne(id: string): Promise<ExternalPassPlanView> {
    const key = id.trim();
    const plan = await this.prisma.passPlan.findFirst({
      where: {
        OR: [
          { externalId: key },
          { slug: key },
          ...(UUID_PATTERN.test(key) ? [{ id: key }] : []),
        ],
        isActive: true,
        hidden: false,
      },
    });
    if (!plan) {
      throw new NotFoundException(`Access pass ${id} not found`);
    }
    return this.toExternalPass(plan);
  }

  private toExternalPass(plan: PassPlan): ExternalPassPlanView {
    return {
      id: plan.externalId,
      externalId: plan.externalId,
      name: plan.name,
      slug: plan.slug,
      description: plan.description,
      price: fromMinorPence(plan.priceMinor),
      currency: plan.currency,
      durationDays: plan.durationDays,
      features: plan.features,
      configuration: passConfigView(plan.configuration),
      isActive: plan.isActive,
      purchaseEnabled: plan.purchaseEnabled,
      codeRedemptionEnabled: plan.codeRedemptionEnabled,
      updatedAt: plan.updatedAt.toISOString(),
    };
  }
}
