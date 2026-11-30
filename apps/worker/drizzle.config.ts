import { defineConfig } from "drizzle-kit";

// `npm run db:generate -w @home-budget/worker` writes the SQL migrations to ./migrations (Wrangler applies them).
// Nothing here connects to a database: generate only reads the schema.
export default defineConfig({
	dialect: "sqlite",
	schema: "./src/db/schema.ts",
	out: "./migrations",
});
