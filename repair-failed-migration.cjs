
require("dotenv").config();
const { Client } = require("pg");

async function repairMigration() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    await client.connect();
    await client.query("BEGIN");

    const duplicateUsers = await client.query(`
      SELECT "userId"
      FROM payments
      GROUP BY "userId"
      HAVING COUNT(*) > 1
    `);

    const duplicateCustomers = await client.query(`
      SELECT "stripeCustomerId"
      FROM payments
      GROUP BY "stripeCustomerId"
      HAVING COUNT(*) > 1
    `);

    if (duplicateUsers.rows.length || duplicateCustomers.rows.length) {
      throw new Error("Duplicate records found. Repair stopped.");
    }

    await client.query(`
      CREATE UNIQUE INDEX "payments_stripeCustomerId_key"
      ON "payments" ("stripeCustomerId")
    `);

    await client.query(`
      CREATE UNIQUE INDEX "payments_userId_key"
      ON "payments" ("userId")
    `);

    await client.query("COMMIT");

    console.log("Both unique indexes restored successfully.");
  } catch (error) {
    await client.query("ROLLBACK");
    console.error("Repair failed:", error.message);
  } finally {
    await client.end();
  }
}

repairMigration();
