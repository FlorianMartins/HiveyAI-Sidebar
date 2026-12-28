// The Web tab embeds provider sites. Three lists have to agree for a provider to work: the rule
// that strips its anti-framing headers, the bridge content script that runs inside the frame (and
// tells the sidebar the page really loaded), and the guard that keeps the agent away from those
// signed-in tabs. Copilot broke when copilot.microsoft.com started redirecting to copilot.com and
// only one of the three knew the new host — the frame showed « Firefox ne peut pas ouvrir cette
// page ». These tests make that drift fail here instead.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { isWebChatUrl } from "../src/lib/memory-policy.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (f) => JSON.parse(readFileSync(join(ROOT, f), "utf8"));

const RULE_DOMAINS = json("rules/frame-unblock.json")[0].condition.requestDomains;
const bridgeMatches = (manifest) =>
  json(manifest).content_scripts.find((c) => c.js.some((j) => j.endsWith("webchat-bridge.js"))).matches;
// The URLs the Web tab's provider menu opens.
const MENU_URLS = [...readFileSync(join(ROOT, "src/sidebar/sidebar.html"), "utf8").matchAll(/class="wc-opt"[^>]*data-url="([^"]+)"/g)].map((m) => m[1]);
const covered = (host, domains) => domains.some((d) => host === d || host.endsWith("." + d));

test("every provider in the Web menu can be framed, bridged and is off limits to the agent", () => {
  assert.ok(MENU_URLS.length >= 10, "the provider menu was found");
  for (const u of MENU_URLS) {
    const host = new URL(u).hostname;
    assert.ok(covered(host, RULE_DOMAINS), `${host}: its anti-framing headers are stripped`);
    for (const m of ["manifest.json", "manifest.chrome.json"]) {
      const hosts = bridgeMatches(m).map((p) => new URL(p.replace("*.", "")).hostname);
      assert.ok(covered(host, hosts), `${host}: the bridge runs inside the frame (${m})`);
    }
    assert.equal(isWebChatUrl(u), true, `${host}: the agent may not act on it`);
  }
});

test("Copilot's new home (copilot.com) is framed, bridged and guarded like copilot.microsoft.com", () => {
  assert.ok(covered("copilot.com", RULE_DOMAINS));
  for (const m of ["manifest.json", "manifest.chrome.json"]) assert.ok(bridgeMatches(m).includes("https://copilot.com/*"), m);
  assert.equal(isWebChatUrl("https://copilot.com/chats/abc"), true);
});

test("every bridged host is also unblocked — a bridge in a frame the browser refuses is useless", () => {
  for (const m of ["manifest.json", "manifest.chrome.json"]) {
    for (const p of bridgeMatches(m)) {
      const host = new URL(p.replace("*.", "")).hostname;
      assert.ok(covered(host, RULE_DOMAINS), `${host} (${m})`);
    }
  }
});

test("the frame rule only serves this add-on's pages (and a provider frame navigating itself), never a third-party page", async () => {
  const { frameUnblockRule } = await import("../src/lib/frame-unblock.js");
  const base = json("rules/frame-unblock.json")[0];
  const rule = frameUnblockRule(base, "11111111-2222-3333-4444-555555555555");
  assert.deepEqual(rule.condition.requestDomains, base.condition.requestDomains);
  assert.equal(rule.condition.initiatorDomains[0], "11111111-2222-3333-4444-555555555555");
  assert.deepEqual(rule.condition.initiatorDomains.slice(1), base.condition.requestDomains, "a provider's own frame may navigate (sign-in, links)");
  assert.deepEqual(rule.condition.resourceTypes, ["sub_frame"]);
  for (const m of ["manifest.json", "manifest.chrome.json"]) {
    const rs = json(m).declarative_net_request.rule_resources.find((r) => r.id === "frame_unblock");
    assert.equal(rs.enabled, false, `${m}: the unconditional static ruleset stays off — it let any site frame the user's chats`);
  }
});

// What a provider GENERATES (artifacts, created files, canvas) is framed by the site from another
// domain, whose frame-ancestors names the site alone. Inside the Web tab the top ancestor is this
// add-on: the browser refused those frames, and a conversation with generated files could not be opened.
test("generated-content frames open in the panel only, and only when a provider's page asks for them", async () => {
  const { sandboxUnblockRule, frameUnblockRule, SANDBOX_DOMAINS, TAB_ID_NONE } = await import("../src/lib/frame-unblock.js");
  const base = json("rules/frame-unblock.json")[0];
  const rule = sandboxUnblockRule(base, [42, -5, undefined]);
  for (const host of ["www.claudeusercontent.com", "web-sandbox.oaiusercontent.com", "x.scf.usercontent.goog"]) {
    assert.ok(covered(host, rule.condition.requestDomains), `${host} is unblocked`);
  }
  assert.deepEqual(rule.condition.requestDomains, SANDBOX_DOMAINS);
  assert.deepEqual(rule.condition.initiatorDomains, base.condition.requestDomains, "asked for by a provider's page, never by a third-party site");
  assert.deepEqual(rule.condition.tabIds, [TAB_ID_NONE, 42], "the panel, and a tab showing the panel — not the user's ordinary tabs");
  assert.deepEqual(rule.condition.resourceTypes, ["sub_frame"]);
  assert.notEqual(rule.id, frameUnblockRule(base, "host").id, "its own rule: refreshing one never removes the other");
});

test("both frame rules are installed, and a browser that refuses the second keeps the first", async () => {
  const { registerFrameUnblock, FRAME_UNBLOCK_RULE_ID, SANDBOX_UNBLOCK_RULE_ID } = await import("../src/lib/frame-unblock.js");
  const base = json("rules/frame-unblock.json");
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ json: async () => base });
  try {
    const api = (refuseSecond) => {
      const added = [];
      return {
        added,
        runtime: { getURL: (p) => "moz-extension://abc/" + String(p).replace(/^\//, "") },
        tabs: { query: async () => [{ id: 7, url: "moz-extension://abc/src/sidebar/sidebar.html" }, { id: 8, url: "https://claude.ai/" }] },
        declarativeNetRequest: { updateSessionRules: async ({ addRules }) => {
          if (refuseSecond && addRules[0].id === SANDBOX_UNBLOCK_RULE_ID) throw new Error("tabIds unsupported");
          added.push(...addRules);
        } },
      };
    };
    const ok = api(false);
    assert.equal(await registerFrameUnblock(ok), true);
    assert.deepEqual(ok.added.map((r) => r.id), [FRAME_UNBLOCK_RULE_ID, SANDBOX_UNBLOCK_RULE_ID]);
    assert.deepEqual(ok.added[1].condition.tabIds, [-1, 7], "only the tab showing this add-on's own page");
    const partial = api(true);
    assert.equal(await registerFrameUnblock(partial), true);
    assert.deepEqual(partial.added.map((r) => r.id), [FRAME_UNBLOCK_RULE_ID]);
  } finally { globalThis.fetch = realFetch; }
});
