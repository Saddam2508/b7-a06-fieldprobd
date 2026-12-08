
import app from "./app";
import config from "./config";
import { prisma } from "./lib/prisma";
import { connectRedis, disconnectRedis } from "./lib/redis";

const port = config.port || 5000;

async function main() {
  try {
    await prisma.$connect();
    console.log("Database connected successfully");

    await connectRedis();

    app.listen(port, () => {
      console.log(`Server is running port ${port}`);
    });
  } catch (error) {
    console.error("Error starting the server:", error);

    await disconnectRedis().catch(() => {});
    await prisma.$disconnect();

    process.exit(1);
  }
}

main();
