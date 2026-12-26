import { config } from "dotenv";

// Imported first: some modules read their settings as they load.
config({ path: ".env.local" });
