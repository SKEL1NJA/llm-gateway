import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const DEFAULT_MODELS = [
  {
    slug: "meta-llama/llama-3.3-70b-instruct:free",
    provider: "openrouter",
    inputCostPer1m: "0.000000",
    outputCostPer1m: "0.000000",
    isEnabled: true,
  },
  {
    slug: "gemini-2.5-flash",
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
