import { Pool } from "pg";
import { memoryStore } from "../src/stores/memory.ts";
import { postgresStore } from "../src/stores/postgres.ts";
import { testStore } from "./store-contract.ts";

testStore("memory", async () => memoryStore());

const url = process.env.TEST_DATABASE_URL;
testStore("postgres", async (t) => {
  const pool = new Pool({ connectionString: url });
  t.after(() => pool.end());
  await pool.query("DROP TABLE IF EXISTS tasks, queries, sites");
  return postgresStore(pool);
}, { skip: !url && "set TEST_DATABASE_URL to an empty Postgres database" });
