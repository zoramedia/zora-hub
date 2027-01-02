import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const scripts = {
  install: readFileSync(new URL("../skills/zora-install/install.sh", import.meta.url), "utf8"),
  update: readFileSync(new URL("../skills/zora-install/update.sh", import.meta.url), "utf8"),
};

test("interactive prompts pass the prompt to readline (-p) so wrapped input does not jump the cursor", () => {
  for (const [name, source] of Object.entries(scripts)) {
    const plain = source.match(/IFS= read -r -e -p "\$prompt" line/g) ?? [];
    const secret = source.match(/IFS= read -r -s -e -p "\$prompt" line/g) ?? [];
    assert.ok(plain.length >= 2, `${name}: ask_text must pass -p in both TTY branches`);
    assert.ok(secret.length >= 2, `${name}: ask_secret must pass -p in both TTY branches`);
  }
});

test("install dir defaults to /vol1/zora when /vol1 exists and is writable, else $HOME/zora", () => {
  const source = scripts.install;
  assert.match(source, /DEFAULT_INSTALL_DIR="\$HOME\/zora"/);
  assert.match(source, /if \[ -d \/vol1 \] && \[ -w \/vol1 \]; then DEFAULT_INSTALL_DIR="\/vol1\/zora"; fi/);
  assert.match(source, /ask_text "Zora 部署目录 \[\$DEFAULT_INSTALL_DIR\]: " "\$DEFAULT_INSTALL_DIR"/);
  assert.ok(!source.includes('ask_text "Zora 部署目录 [$HOME/zora]: " "$HOME/zora"'));
});
