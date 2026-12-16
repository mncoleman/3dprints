import "server-only";
import { Pool } from "pg";

if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL missing from env");

const globalForDb = globalThis as unknown as { pgPool?: Pool };

/** One shared Postgres pool (node-postgres). */
export const db = globalForDb.pgPool ?? new Pool({ connectionString: process.env.DATABASE_URL, max: 5, connectionTimeoutMillis: 10_000 });
globalForDb.pgPool = db;
