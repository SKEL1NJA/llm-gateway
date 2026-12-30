import { PrismaClient } from "@prisma/client";

const MOCK_MODEL_SLUG = "mock/load-test";
const LOADTEST_EMAIL_SUFFIX = "@loadtest.local";

async function run() {
  const mode = process.argv[2];

  if (mode !== "enable" && mode !== "cleanup") {
    console.error("Usage: tsx prisma/mock-model.ts <enable|cleanup>");
    process.exit(1);
  }

  if (mode === "enable" && process.env.NODE_ENV === "production") {
    console.error("Refusing to enable mock model when NODE_ENV is production.");
    process.exit(1);
  }

  const prisma = new PrismaClient();

  try {
    if (mode === "enable") {
      await prisma.model.upsert({
        where: { slug: MOCK_MODEL_SLUG },
        update: {
          provider: "mock",
          inputCostPer1m: "0.150000",
          outputCostPer1m: "0.600000",
          isEnabled: true,
        },
        create: {
          slug: MOCK_MODEL_SLUG,
          provider: "mock",
          inputCostPer1m: "0.150000",
          outputCostPer1m: "0.600000",
          isEnabled: true,
        },
      });
      console.log(`Enabled mock model "${MOCK_MODEL_SLUG}" (provider: mock).`);
      return;
    }

    await prisma.model.updateMany({
      where: { slug: MOCK_MODEL_SLUG },
      data: { isEnabled: false },
    });

    const deletedLogs = await prisma.requestLog.deleteMany({
      where: {
        project: {
          owner: {
            email: { endsWith: LOADTEST_EMAIL_SUFFIX },
          },
        },
      },
    });

    const deletedUsers = await prisma.user.deleteMany({
      where: {
        email: { endsWith: LOADTEST_EMAIL_SUFFIX },
      },
    });

    console.log(
      `Disabled "${MOCK_MODEL_SLUG}" and cleaned up ${deletedLogs.count} load-test log(s) across ${deletedUsers.count} temporary user(s).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
