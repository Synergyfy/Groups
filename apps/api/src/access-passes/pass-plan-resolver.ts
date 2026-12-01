import type { PassPlan } from "../generated/prisma/client.js";
import type { PrismaService } from "../prisma/prisma.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolve a pass product from the id Central Hub published.
 *
 * `externalId` is the canonical, immutable key. The UUID and slug fallbacks keep
 * bundles configured before the external id existed working, and the name
 * fallback covers legacy payloads that only carried a display name.
 */
export async function resolvePassPlanByExternalId(
  prisma: PrismaService,
  externalId: string | null | undefined,
  name?: string | null,
): Promise<PassPlan | null> {
  const key = externalId?.trim();
  if (key) {
    const byExternal = await prisma.passPlan.findUnique({
      where: { externalId: key },
    });
    if (byExternal) return byExternal;

    if (UUID_PATTERN.test(key)) {
      const byId = await prisma.passPlan.findUnique({ where: { id: key } });
      if (byId) return byId;
    }

    const bySlug = await prisma.passPlan.findUnique({
      where: { slug: key },
    });
    if (bySlug) return bySlug;
  }

  if (name?.trim()) {
    return prisma.passPlan.findFirst({
      where: { name: { equals: name.trim(), mode: "insensitive" } },
    });
  }

  return null;
}
