// The Web tab frames provider sites (Claude, ChatGPT, Gemini…), which refuse to be framed: the
// rule below removes their anti-framing headers. It used to do so for EVERY frame of those sites,
// whoever framed them — so any web page could frame the user's signed-in chats in a hidden frame
// (clickjacking). It now applies only when the frame is loaded by this extension's own pages, or
// when a provider's frame navigates itself (signing in, following a link) — a third-party page
// framing them gets the sites' own refusal, as without the add-on.
//
// The extension's host is only known at run time (Firefox gives every install its own id), so the
// rule is a session rule built here; rules/frame-unblock.json keeps the list of sites and the
// headers, and its static ruleset is disabled.

export const FRAME_UNBLOCK_RULE_ID = 1001;

/** The session rule: `base` is the rule of rules/frame-unblock.json, `extHost` this add-on's host. */
export function frameUnblockRule(base, extHost) {
  const domains = base.condition.requestDomains;
  return {
    id: FRAME_UNBLOCK_RULE_ID,
    priority: base.priority || 1,
    action: base.action,
    condition: {
      resourceTypes: ["sub_frame"],
      requestDomains: domains,
      initiatorDomains: [extHost, ...domains],
    },
  };
}

// What a provider GENERATES (Claude's artifacts and created files, ChatGPT's canvas and file
// previews, Gemini's canvas) is shown by the site in a frame of ANOTHER domain, whose
// `frame-ancestors` names the site alone. Every ancestor has to match: in the Web tab the top one is
// this add-on, so the browser refused that frame and a conversation with generated files showed
// nothing to open. Those frames get the same treatment as the sites — only when a provider's page
// asks for them, and only in this add-on's panel (not in the user's ordinary tabs, where the sites'
// own policy stays whole: the frame's other protections are in that same header).
export const SANDBOX_UNBLOCK_RULE_ID = 1002;
export const SANDBOX_DOMAINS = [
  "claudeusercontent.com", // Claude: artifacts, created files, previews
  "claudemcpcontent.com",  // Claude: connector apps
  "oaiusercontent.com",    // ChatGPT: canvas, file previews (web-sandbox, files)
  "usercontent.goog",      // Gemini: canvas, generated apps
];
/** Not a tab: the side panel (Chromium) and the sidebar (Firefox). */
export const TAB_ID_NONE = -1;

/** The rule for the generated-content frames. `tabIds`: the tabs showing this add-on's own pages. */
export function sandboxUnblockRule(base, tabIds = []) {
  return {
    id: SANDBOX_UNBLOCK_RULE_ID,
    priority: base.priority || 1,
    action: base.action,
    condition: {
      resourceTypes: ["sub_frame"],
      requestDomains: SANDBOX_DOMAINS,
      initiatorDomains: base.condition.requestDomains,
      tabIds: [TAB_ID_NONE, ...tabIds.filter((id) => Number.isInteger(id) && id >= 0)],
    },
  };
}

/** The tabs showing one of this add-on's pages (the panel opened full screen). */
async function ownTabIds(api) {
  try {
    const root = api.runtime.getURL("/");
    return (await api.tabs.query({})).filter((tab) => (tab.url || tab.pendingUrl || "").startsWith(root)).map((tab) => tab.id);
  } catch (_) { return []; }
}

/** Install (or refresh) the rules. Safe to call on every background start. */
export async function registerFrameUnblock(api) {
  const dnr = api.declarativeNetRequest;
  if (!dnr || !dnr.updateSessionRules) return false;
  const base = (await (await fetch(api.runtime.getURL("rules/frame-unblock.json"))).json())[0];
  const extHost = new URL(api.runtime.getURL("/")).host;
  const rule = frameUnblockRule(base, extHost);
  await dnr.updateSessionRules({ removeRuleIds: [rule.id], addRules: [rule] });
  // On its own: a browser that refuses it leaves the sites themselves showing.
  try {
    const sandbox = sandboxUnblockRule(base, await ownTabIds(api));
    await dnr.updateSessionRules({ removeRuleIds: [sandbox.id], addRules: [sandbox] });
  } catch (_) {}
  return true;
}
