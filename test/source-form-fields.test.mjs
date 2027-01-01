import assert from "node:assert/strict";
import { test } from "node:test";

const { sourceFormPage } = await import("../dist/templates.js");

function gyCookieTag(html) {
  const match = /<input name="gy_cookie"[^>]*>/.exec(html);
  assert.ok(match, "gy_cookie input should be rendered");
  return match[0];
}

test("gy_cookie is required only when adding a gy source without a saved cookie", () => {
  assert.match(gyCookieTag(sourceFormPage(null, "csrf")), /\srequired\s/);
  const withSavedCookie = sourceFormPage({ id: 2, name: "观影", type: "gy", base_url: "https://example.com", has_gy_cookie: true }, "csrf");
  assert.doesNotMatch(gyCookieTag(withSavedCookie), /\srequired\s/);
});

test("hidden source fieldsets are disabled so hidden required inputs do not block submission", () => {
  const html = sourceFormPage(null, "csrf");
  const names = [...html.matchAll(/<fieldset data-source-fields="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.includes("gy"));
  const fieldsets = names.map((name) => ({ name, style: {}, disabled: false, getAttribute: (attribute) => attribute === "data-source-fields" ? name : null }));
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(script, "source form should include its inline script");
  const document = {
    getElementById: (id) => id === "sourceType" ? { value: "apibay" } : null,
    querySelectorAll: (selector) => selector === "[data-source-fields]" ? fieldsets : [],
  };
  new Function("document", script)(document);
  for (const fieldset of fieldsets) {
    const visible = fieldset.name === "apibay";
    assert.equal(fieldset.style.display, visible ? "block" : "none");
    assert.equal(fieldset.disabled, !visible, fieldset.name + " disabled state should match its visibility");
  }
});
