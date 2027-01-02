import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const script = fileURLToPath(new URL("../skills/zora-install/update.sh", import.meta.url));
const source = readFileSync(script, "utf8");

test("Chromium sidecar install option is accepted and documented in --help", () => {
  const help = execFileSync("bash", [script, "--help"], { encoding: "utf8" });
  assert.match(help, /hub-chrom/);
  assert.match(help, /Chromium sidecar/);
  assert.match(help, /500MB/);
  assert.match(source, /hub-chrom\|install-hub-chrom\|chrom\)/);
  assert.match(source, /pengnanke\/zora-hub-chrom:latest/);
  assert.match(source, /pengnanke\/zora-hub-chrom-arm:latest/);
});

test("hidden Chromium option is recognized by the argument parser", () => {
  let stderr = "";
  try {
    execFileSync("bash", [script, "install-hub-chrom"], { encoding: "utf8", env: { ...process.env, ZORA_UPDATE_STATE_FILE: "/tmp/zora-update-chrom-no-state.env" }, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    stderr = String(error.stderr || "");
  }
  assert.match(stderr, /找不到安装信息/);
  assert.doesNotMatch(stderr, /未知参数/);
});

test("hidden Chromium option uses a sidecar browser and keeps the standard hub image", () => {
  assert.match(source, /ZORA_SEEDHUB_BROWSER_URL: http:\/\/browser:3100/);
  assert.match(source, /seedhub-browser-server\.js/);
  assert.match(source, /ZORA_SEEDHUB_BROWSER_IMAGE/);
  assert.match(source, /pengnanke\/zora-hub:latest/);
  assert.match(source, /pengnanke\/zora-hub-arm:latest/);
  assert.doesNotMatch(source, /hub_image="\$\(hub_chrom_image\)"/);
});
