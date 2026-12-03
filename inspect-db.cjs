require("dotenv").config();
const { Client } = require("pg");

async function inspectDatabase() {
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
  });

  try {
    await client.connect();

    console.log("\n--- WeekDay Enum ---");

    const enumResult = await client.query(`
      SELECT
        n.nspname AS schema_name,
        t.typname AS type_name
      FROM pg_type t
      JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE t.typname = 'WeekDay'
    `);

    console.table(enumResult.rows);

    console.log("\n--- Payment Indexes ---");

    const indexResult = await client.query(`
      SELECT schemaname, indexname
      FROM pg_indexes
      WHERE tablename = 'payments'
      ORDER BY indexname
    `);

    console.table(indexResult.rows);
  } catch (error) {
    console.error("Inspection failed:", error.message);
  } finally {
    await client.end();
  }
}

inspectDatabase();