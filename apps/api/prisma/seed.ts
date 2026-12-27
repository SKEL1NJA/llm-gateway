import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const DEFAULT_MODELS = [
  {
    slug: "nvidia/nemotron-3.5-super-vl:free",
    provider: "openrouter",
    inputCostPer1m: "0.000000",
    outputCostPer1m: "0.000000",
    isEnabled: true,
  },
  {
    slug: "gemini-3.5-flash-lite",
    provider: "gemini",
    inputCostPer1m: "0.000000",
    outputCostPer1m: "0.000000",
    isEnabled: true,
  },
  {
    slug: "llama-3.3-70b-versatile",
    provider: "groq",
    inputCostPer1m: "0.590000",
    outputCostPer1m: "0.790000",
    isEnabled: true,
  },
  {
    slug: "invalid/fallback-test:free",
    provider: "openrouter",
    inputCostPer1m: "0.000000",
    outputCostPer1m: "0.000000",
    isEnabled: true,
  },
];

async function main() {
  for (const model of DEFAULT_MODELS) {
    await prisma.model.upsert({
      where: { slug: model.slug },
      update: model,
      create: model,
    });
  }
  console.log(`Seeded ${DEFAULT_MODELS.length} models.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
