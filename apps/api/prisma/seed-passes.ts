import { config } from "dotenv";
import { resolve } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";

config({
  path: [
    resolve(import.meta.dirname, "../../../.env"),
    resolve(import.meta.dirname, "../.env"),
  ],
});

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

type SeedPass = {
  slug: string;
  name: string;
  description: string;
  priceMinor: number;
  durationDays: number;
  features: string[];
  configuration: {
    quotas: Record<string, number>;
    featureFlags: Record<string, boolean>;
    disabledNavIds: string[];
  };
};

const PASSES: SeedPass[] = [
  {
    slug: "gift-7-day",
    name: "Gift Pass",
    description:
      "A free week to explore groups, circles and the business dashboard. Perfect for a trial or a thank-you.",
    priceMinor: 0,
    durationDays: 7,
    features: [
      "Up to 3 groups and 2 circles",
      "Full dashboard for 7 days",
      "Join any open group",
    ],
    configuration: {
      quotas: { maxGroups: 3, maxCircles: 2, maxTeamMembers: 3, monthlyPoints: 500 },
      featureFlags: { canCreateGroups: true, hasAdvancedAnalytics: false, canRunPaidGroups: false },
      disabledNavIds: [],
    },
  },
  {
    slug: "starter-30-day",
    name: "Starter Pass",
    description:
      "Thirty days of the core workspace — enough to launch a group, build a circle and test the water.",
    priceMinor: 1900,
    durationDays: 30,
    features: [
      "Up to 5 groups and 3 circles",
      "Create and manage paid groups",
      "Standard dashboard analytics",
    ],
    configuration: {
      quotas: { maxGroups: 5, maxCircles: 3, maxTeamMembers: 5, monthlyPoints: 2000 },
      featureFlags: { canCreateGroups: true, hasAdvancedAnalytics: false, canRunPaidGroups: true },
      disabledNavIds: [],
    },
  },
  {
    slug: "market-leader-90-day",
    name: "Market Leader",
    description:
      "A full quarter of the commercial toolkit, with the highest limits and advanced reporting.",
    priceMinor: 4999,
    durationDays: 90,
    features: [
      "Up to 25 groups and 15 circles",
      "Advanced analytics and engagement reports",
      "Run paid groups and campaigns",
      "Priority support",
    ],
    configuration: {
      quotas: { maxGroups: 25, maxCircles: 15, maxTeamMembers: 25, monthlyPoints: 10000 },
      featureFlags: { canCreateGroups: true, hasAdvancedAnalytics: true, canRunPaidGroups: true },
      disabledNavIds: [],
    },
  },
  {
    slug: "growth-90-day",
    name: "Growth Pass",
    description:
      "Ninety days of growth tooling for a team that is scaling its network and circles.",
    priceMinor: 2999,
    durationDays: 90,
    features: [
      "Up to 15 groups and 10 circles",
      "Advanced analytics",
      "Invitation and network tools",
    ],
    configuration: {
      quotas: { maxGroups: 15, maxCircles: 10, maxTeamMembers: 15, monthlyPoints: 6000 },
      featureFlags: { canCreateGroups: true, hasAdvancedAnalytics: true, canRunPaidGroups: true },
      disabledNavIds: [],
    },
  },
];

try {
  for (const pass of PASSES) {
    await prisma.passPlan.upsert({
      where: { slug: pass.slug },
      create: {
        ...pass,
        externalId: pass.slug,
        configuration: pass.configuration,
        isActive: true,
        purchaseEnabled: true,
        codeRedemptionEnabled: true,
        hidden: false,
      },
      update: {
        name: pass.name,
        description: pass.description,
        priceMinor: pass.priceMinor,
        durationDays: pass.durationDays,
        features: pass.features,
        configuration: pass.configuration,
        isActive: true,
        purchaseEnabled: true,
        codeRedemptionEnabled: true,
      },
    });
  }
  const total = await prisma.passPlan.count();
  console.log(`Seeded ${PASSES.length} access passes. Total pass plans: ${total}.`);
} finally {
  await prisma.$disconnect();
}
