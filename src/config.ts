import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

export const PORT = Number(process.env.PORT || 3000);
export const DATA_DIR = path.resolve(process.env.HUB_DATA_DIR || "data");

// SQLite database file. Defaults to <DATA_DIR>/zora-hub.sqlite (in Docker that is
// /app/data/zora-hub.sqlite on the zorahub_appdata volume).
export const DB_PATH = (() => {
  const configured = (process.env.HUB_DB_PATH || "").trim();
  return configured ? path.resolve(configured) : path.join(DATA_DIR, "zora-hub.sqlite");
})();

// Prefer an explicit CONFIG_ENCRYPTION_KEY (advanced deployment). If it is not
// set, keep one auto-generated key in the persisted app data volume so that
// encrypted credentials remain readable across restarts and container rebuilds.
function loadConfigEncryptionKey(): string {
  const configured = (process.env.CONFIG_ENCRYPTION_KEY || "").trim();
  if (configured) return configured;

  const keyFile = path.join(DATA_DIR, "config-encryption-key");
  try {
    const existing = fs.readFileSync(keyFile, "utf8").trim();
    if (existing) return existing;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const generated = randomBytes(32).toString("hex");
  try {
    fs.writeFileSync(keyFile, generated + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    console.log(`[hub] generated CONFIG_ENCRYPTION_KEY -> ${keyFile} (keep this volume)`);
    return generated;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      const existing = fs.readFileSync(keyFile, "utf8").trim();
      if (existing) return existing;
    }
    throw error;
  }
}

export const CONFIG_ENCRYPTION_KEY = loadConfigEncryptionKey();
export const ADMIN_USERNAME = (process.env.HUB_ADMIN_USERNAME || "admin").trim();
export const ADMIN_PASSWORD = process.env.HUB_ADMIN_PASSWORD || "";
export const INITIAL_ACCESS_KEY = process.env.HUB_ACCESS_KEY || "";
export const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || "").replace(/\/+$/, "");

// Zora -> Hub console auto-login (one-time ticket). Set HUB_ZORA_SSO=0 to disable.
export const ZORA_CONSOLE_SSO = process.env.HUB_ZORA_SSO !== "0";
