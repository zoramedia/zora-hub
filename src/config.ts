import "dotenv/config";

export const PORT = Number(process.env.PORT || 3000);
export const DATABASE_URL = process.env.DATABASE_URL || "postgres://zorahub:zorahub@localhost:5432/zorahub";
export const CONFIG_ENCRYPTION_KEY = process.env.CONFIG_ENCRYPTION_KEY || "zora-hub-dev-key-change-me";
export const ADMIN_USERNAME = (process.env.HUB_ADMIN_USERNAME || "admin").trim();
export const ADMIN_PASSWORD = process.env.HUB_ADMIN_PASSWORD || "";
export const INITIAL_ACCESS_KEY = process.env.HUB_ACCESS_KEY || "";
export const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");
