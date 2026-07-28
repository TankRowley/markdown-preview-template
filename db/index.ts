import { drizzle } from "drizzle-orm/d1";
import * as schema from "./schema";

function runtimeDb() {
  return (globalThis as typeof globalThis & { __SITES_DB?: D1Database }).__SITES_DB;
}

export function getDb() {
  const db = runtimeDb();
  if (!db) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB` or let your control plane inject the real binding values before using the database."
    );
  }

  return drizzle(db, { schema });
}

export function getD1() {
  const db = runtimeDb();
  if (!db) {
    throw new Error(
      "Cloudflare D1 binding `DB` is unavailable. Set the `d1` field in .openai/hosting.json to `DB`."
    );
  }
  return db;
}
