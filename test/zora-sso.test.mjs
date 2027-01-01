import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createHash, randomBytes, scryptSync } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "zora-hub-sso-test-"));
process.env.HUB_DATA_DIR = dataDir;
process.env.HUB_ADMIN_PASSWORD = "sso-test-password";
process.env.HUB_ADMIN_USERNAME = "admin";
process.env.CONFIG_ENCRYPTION_KEY = "sso-test-key";
process.env.HUB_ACCESS_KEY = "zh_sso_test_key";

const db = await import("../dist/db.js");
await db.initDb();
after(() => { db.sqlite.close(); rmSync(dataDir, { recursive: true, force: true }); });

function hashOf(ticket) { return createHash("sha256").update(ticket).digest("hex"); }

test("Zora console login tickets are random, stored hashed, single-use and expire", async () => {
  const first = await db.createLoginTicket();
  assert.ok(first && first.ticket.length >= 32);
  const rows = await db.query("SELECT ticket_hash, consumed_at FROM hub_login_tickets WHERE ticket_hash = $1", [hashOf(first.ticket)]);
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].ticket_hash, first.ticket);
  assert.equal(rows[0].consumed_at, null);
  const adminId = await db.consumeLoginTicket(first.ticket);
  assert.equal(typeof adminId, "number");
  assert.equal(await db.consumeLoginTicket(first.ticket), null, "a ticket can only be used once");

  const expired = await db.createLoginTicket();
  await db.query("UPDATE hub_login_tickets SET expires_at = $2 WHERE ticket_hash = $1", [hashOf(expired.ticket), new Date(Date.now() - 1000).toISOString()]);
  assert.equal(await db.consumeLoginTicket(expired.ticket), null, "expired tickets are rejected");
  assert.equal(await db.consumeLoginTicket("not-a-ticket"), null);
});

test("ticket login does not depend on the administrator password hash", async () => {
  const salt = randomBytes(16);
  const hash = scryptSync("changed-password", salt, 64);
  await db.query("UPDATE hub_admins SET password_hash = $1 WHERE username = $2", [salt.toString("base64url") + "." + hash.toString("base64url"), "admin"]);
  const ticket = await db.createLoginTicket();
  assert.equal(typeof await db.consumeLoginTicket(ticket.ticket), "number");
});

test("rotating the access key clears every outstanding ticket", async () => {
  const pending = await db.createLoginTicket();
  await db.rotateAccessKey();
  assert.equal(await db.consumeLoginTicket(pending.ticket), null);
  assert.equal(await db.getAccessKey(), await db.getAccessKey());
  assert.ok((await db.getAccessKey()).startsWith("zh_"));
});