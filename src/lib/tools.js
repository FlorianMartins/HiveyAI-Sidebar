// Agent tool definitions + the browser-side executor.
//
// Definitions are provider-neutral (plain JSON Schema); providers.js adapts them
// to the Anthropic or OpenAI wire format. The executor runs in the sidebar
// context, which holds the privileged `browser.*` APIs.
//
// SAFETY: every tool is tagged `write:true/false`. Write tools (the ones that
// change state — clicking, typing, navigating, opening/closing tabs) go through
// an optional confirmation prompt. On top of that, a hard-coded payment guardrail
// (see content.js) refuses checkout/payment actions when enabled, so the agent
// can fill a cart but can never complete a purchase.

import { calculate } from "./calc.js";
import { isWebChatUrl } from "./memory-policy.js";
import { t } from "./i18n.js";
import { guardPage } from "./page-guard.js";
import { addressesOf } from "./trust.js";

export const TOOLS = [
  {
    name: "read_page",
    description:
      "Read the visible text of the ACTIVE tab (title, URL, text). Use this to answer questions about the page the user is looking at. A long page comes in parts: when the result has `more`, call again with `from` to read on.",
    write: false,
    input_schema: { type: "object", properties: { from: { type: "integer", description: "Where to read from in the page's text; leave it out to start at the beginning." } }, required: [] },
  },
  {
    name: "calculate",
    description:
      "Work out arithmetic exactly: + - * / % and parentheses. Use it for every sum, total, average or price comparison instead of doing it in your head.",
    write: false,
    input_schema: { type: "object", properties: { expression: { type: "string", description: "For example 41+17+8" } }, required: ["expression"] },
  },
  {
    name: "read_selection",
    description:
      "Get the text currently selected by the user in the active tab.",
    write: false,
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "list_tabs",
    description:
      "List the open tabs of the current window (id, title, URL, active).",
    write: false,
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "read_tab",
    description:
      "Read the visible text of a SPECIFIC tab by its id (obtained from list_tabs), without switching to it. Use to compare or gather context across several tabs.",
    write: false,
    input_schema: {
      type: "object",
      properties: { tabId: { type: "integer" }, from: { type: "integer", description: "Where to read from, when the result said there is more." } },
      required: ["tabId"],
    },
  },
  {
    name: "find_elements",
    description:
      "List interactive elements on the page (links, buttons, inputs) each with a 'ref' to use in click_element / fill_input. Pass 'query' (text to look for) to narrow the list.",
    write: false,
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Text/label to filter elements by (optional).",
        },
      },
      required: [],
    },
  },
  {
    name: "web_search",
    description:
      "Search the web and get back the key facts with their source URLs. Use it for up-to-date or outside " +
      "information that the open pages do not give; each call takes time and may be paid, so do not use it " +
      "for what you can read on the page.",
    input_schema: {
      type: "object",
      properties: { query: { type: "string", description: "What to look for, in a few words." } },
      required: ["query"],
    },
  },
  {
    name: "open_tab",
    description: "Open a new tab at the given URL.",
    write: true,
    input_schema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Full URL (https://...)" },
        active: { type: "boolean", description: "Bring the tab to front (default true)." },
      },
      required: ["url"],
    },
  },
  {
    name: "check_links",
    description:
      "Verify candidate URLs in HIDDEN background tabs WITHOUT disturbing the user's tab: each URL is " +
      "opened in the background, loaded, its FINAL url + page title + a short content snippet are read, " +
      "then the tab is CLOSED. Returns one result per URL so you can pick the one that actually WORKS and " +
      "shows the right content (e.g. a film/show really available on a LEGAL platform, not an error or " +
      "geo-block), THEN navigate the main tab to the best one. Read-only; only for legitimate/legal sites.",
    write: false,
    input_schema: {
      type: "object",
      properties: {
        urls: { type: "array", items: { type: "string" }, description: "Up to 5 full https URLs to test." },
      },
      required: ["urls"],
    },
  },
  {
    name: "switch_tab",
    description: "Activate (bring to front) the tab with the given id.",
    write: true,
    input_schema: {
      type: "object",
      properties: { tabId: { type: "integer" } },
      required: ["tabId"],
    },
  },
  {
    name: "close_tab",
    description: "Close the tab with the given id.",
    write: true,
    input_schema: {
      type: "object",
      properties: { tabId: { type: "integer" } },
      required: ["tabId"],
    },
  },
  {
    name: "navigate",
    description: "Navigate the active tab to the given URL.",
    write: true,
    input_schema: {
      type: "object",
      properties: { url: { type: "string" } },
      required: ["url"],
    },
  },
  {
    name: "click_element",
    description:
      "Click an element identified by its 'ref' (from find_elements). Payment/checkout buttons are refused by the safety guardrail.",
    write: true,
    input_schema: {
      type: "object",
      properties: { ref: { type: "string" } },
      required: ["ref"],
    },
  },
  {
    name: "fill_input",
    description:
      "Type text into a field identified by its 'ref'. submit=true then submits the form. Card/payment fields are refused by the safety guardrail.",
    write: true,
    input_schema: {
      type: "object",
      properties: {
        ref: { type: "string" },
        value: { type: "string" },
        submit: { type: "boolean" },
      },
      required: ["ref", "value"],
    },
  },
  {
    name: "fill_form",
    description:
      "Fill a form in one call, by what the page calls its fields, and optionally press a button. Payment and card fields are refused.",
    write: true,
    input_schema: {
      type: "object",
      properties: {
        fields: { type: "object", description: "Each field's label and what to put in it, for example {\"Nom\": \"Léa Martin\", \"E-mail\": \"lea@example.org\"}.", additionalProperties: { type: "string" } },
        submit: { type: "string", description: "The label of the button to press afterwards, for example \"Envoyer\"." },
      },
      required: ["fields"],
    },
  },
  {
    name: "scroll_page",
    description: "Scroll the active tab: 'up', 'down', 'top' or 'bottom'.",
    write: true,
    input_schema: {
      type: "object",
      properties: {
        direction: { type: "string", enum: ["up", "down", "top", "bottom"] },
      },
      required: ["direction"],
    },
  },
  {
    name: "control_media",
    description:
      "Control the page's media player (works on YouTube and standard HTML5 video/audio). " +
      "action: 'play' starts/plays the video, 'pause' pauses it, 'autoplay_on'/'autoplay_off' " +
      "toggle YouTube's autoplay-next setting, and 'autoplay_status' READS the current autoplay " +
      "state (returns {autoplay:true|false}) — call it before claiming whether autoplay is on/off " +
      "instead of guessing. To play a specific song/video, call play with " +
      "`query` (e.g. {action:'play', query:'song name'}) — it searches YouTube, OPENS the first " +
      "result and starts playback by itself in this ONE call, from ANY page. Use this to launch a " +
      "video or enable autoplay; never use a search engine to play media.",
    write: true,
    input_schema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["play", "pause", "autoplay_on", "autoplay_off", "autoplay_status"] },
        query: { type: "string", description: "What to play (song/video name). When set with action 'play', searches YouTube and plays the first result automatically." },
      },
      required: ["action"],
    },
  },
  {
    name: "screenshot",
    description:
      "Capture a SCREENSHOT of the current page (the visible viewport) and SEE it. Use this ONLY " +
      "when the DOM tools aren't enough: content rendered on a <canvas>/in an image/PDF/video, a " +
      "captcha or visual layout you must read, to VISUALLY VERIFY a result, or to decide WHERE to " +
      "click when refs are ambiguous. Prefer read_page / find_elements first — this is the fallback " +
      "for visual reasoning. (Vision-capable models only, e.g. Claude.)",
    input_schema: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Why a screenshot is needed (what you're trying to see/verify)." },
        marks: { type: "boolean", description: "Set-of-Marks: overlay NUMBERED labels on every clickable element and return a legend [n → {x,y,label}]. Then click with click_at using a mark's x,y. Use this when you must click something the DOM refs can't reach." },
      },
    },
  },
  {
    name: "click_at",
    description:
      "Click at exact viewport COORDINATES (x,y in CSS pixels). Use this as a fallback when " +
      "find_elements/click_element can't reach the target (canvas, iframe, custom widget, captcha), " +
      "typically after a `screenshot {marks:true}` — click the x,y of the numbered mark you want.",
    write: true,
    input_schema: {
      type: "object",
      properties: {
        x: { type: "number", description: "X coordinate in CSS pixels (viewport)." },
        y: { type: "number", description: "Y coordinate in CSS pixels (viewport)." },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "recall",
    description:
      "Search the user's long-term memory for anything relevant to a question, and get back a short "
      + "briefing plus the ids of the memories it came from. Use it when the user refers to something "
      + "from an earlier conversation, or asks about their own preferences, decisions or history. "
      + "The briefing is a summary: if it seems thin or you need exact wording, call get_memory with "
      + "one of the returned ids.",
    write: false,
    input_schema: { type: "object", properties: { query: { type: "string", description: "What to look for." } }, required: ["query"] },
  },
  {
    name: "get_memory",
    description:
      "Fetch one memory verbatim by its id, as returned by recall. Use it when the briefing lost a "
      + "detail you need exactly.",
    write: false,
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  },
];

// 🔒 Agent focus: while the agent works, it stays PINNED to the tab it started on, so the
// user can switch to other tabs / browse freely without the agent acting on the wrong page.
let agentPinnedTab = null;
export function setAgentTab(id) { agentPinnedTab = typeof id === "number" ? id : null; }
export function clearAgentTab() { agentPinnedTab = null; }
export function getAgentTab() { return agentPinnedTab; }
async function getActiveTab() {
  if (agentPinnedTab != null) {
    try {
      const t = await browser.tabs.get(agentPinnedTab);
      if (t) return t; // operate on the pinned tab even if it's in the background
    } catch (_) { agentPinnedTab = null; } // tab was closed → fall back to the live active tab
  }
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error("No active tab.");
  return tab;
}

// Send a message to a tab's content script, injecting it on the fly if it is not
// present yet (freshly loaded or restricted page).
async function sendToTab(tabId, message) {
  try {
    return await browser.tabs.sendMessage(tabId, message);
  } catch (e) {
    try {
      await browser.scripting.executeScript({
        target: { tabId },
        files: ["src/content/content.js"],
      });
      return await browser.tabs.sendMessage(tabId, message);
    } catch (e2) {
      throw new Error("Cannot access this page (protected or not loaded).");
    }
  }
}

async function sendToActiveTab(message) {
  const tab = await getActiveTab();
  return sendToTab(tab.id, message);
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
/** A page that says its address does not exist: a short page whose title or first words say so. */
export function looksNotFound(page) {
  if (!page || typeof page.text !== "string") return false;
  const head = `${page.title || ""} ${page.text.slice(0, 300)}`;
  return page.text.length < 1500 && /\b404\b|not found|page introuvable|page non trouv|n'existe pas|does not exist|nicht gefunden|no encontrad/i.test(head);
}

// Resolve once a tab has finished loading (status 'complete'), bounded by a timeout so we
// never hang the agent. Used after navigations so the next tool sees a loaded page.
function waitForTabLoad(tabId, timeout = 12000) {
  return new Promise((resolve) => {
    let done = false, timer = 0;
    const finish = () => {
      if (done) return; done = true; clearTimeout(timer);
      try { browser.tabs.onUpdated.removeListener(listener); } catch (_) {}
      resolve();
    };
    const listener = (id, info) => { if (id === tabId && info.status === "complete") finish(); };
    try { browser.tabs.onUpdated.addListener(listener); } catch (_) {}
    // Already loaded? resolve immediately.
    browser.tabs.get(tabId).then((t) => { if (t && t.status === "complete") finish(); }).catch(() => {});
    timer = setTimeout(finish, timeout);
  });
}

// Send a tab to an address and wait for THAT page. `waitForTabLoad` alone, called just after the update,
// found the page being left still « complete » and returned at once: the caller then read the old page, or
// asked the results page for its player. Here the load is waited for from its start: the tab is seen
// loading (or on another address) first, then complete. A same-page change (#anchor) never loads: a short
// grace covers it.
function goTo(tabId, props, timeout = 15000) {
  return new Promise((resolve) => {
    let done = false, started = false, before = "", timer = 0, grace = 0;
    const finish = () => {
      if (done) return; done = true; clearTimeout(timer); clearTimeout(grace);
      try { browser.tabs.onUpdated.removeListener(listener); } catch (_) {}
      resolve();
    };
    const listener = (id, info, tab) => {
      if (id !== tabId) return;
      if (info.status === "loading" || (info.url && info.url !== before) || (tab && tab.url && tab.url !== before && tab.status === "loading")) started = true;
      if (started && info.status === "complete") finish();
    };
    try { browser.tabs.onUpdated.addListener(listener); } catch (_) {}
    timer = setTimeout(finish, timeout);
    browser.tabs.get(tabId).then((tab) => { before = (tab && tab.url) || ""; }).catch(() => {})
      .then(() => browser.tabs.update(tabId, props))
      .then(() => {
        grace = setTimeout(() => {
          if (started) return;
          browser.tabs.get(tabId).then((tab) => { if (!tab || tab.status === "complete") finish(); else started = true; }).catch(finish);
        }, 2500);
      })
      .catch(finish);
  });
}

// Robust, model-independent "play media" orchestration. From ANY starting page:
//   • optional `query` → navigate to YouTube search results,
//   • the content script returns the first result's watchUrl → real navigation to it,
//   • wait for load, then drive playback (with one retry if the player isn't ready yet).
// Doing this in the tool (not by chaining model turns) is why playback is now reliable.
let lastPlay = null; // { query, url } of the video the last play-with-query opened
async function playMedia(query) {
  const tab = await getActiveTab();
  // The starting tab is often UN-scriptable (a fresh "new tab", the extension page, or any
  // protected URL the agent was pinned to) — there sendToTab THROWS. Don't let that abort the
  // whole action: swallow it and, if we know what to play, just navigate this tab to YouTube.
  const tryPlay = async () => {
    // soundLabel: the button put on the paused video when the browser allows sound only after a click.
    try { return await sendToTab(tab.id, { type: "control_media", action: "play", soundLabel: t("agent.media.soundOn") }); }
    catch (_) { return null; }
  };
  // Poll after a navigation: a freshly-loaded YouTube page (SPA) often isn't ready — the content
  // script may not have injected yet, or the result list is still rendering. A busy machine can take
  // many seconds; this stops as soon as it is there.
  const poll = async (ok) => {
    let r = await tryPlay();
    for (let i = 0; i < 24 && !(r && ok(r)); i++) { await delay(650); r = await tryPlay(); }
    return r;
  };
  // A NEW song: the tab may still hold the previous one, paused — playing whatever is there would
  // restart the old song and skip the search (« il remet play sur l'ancienne musique »). The tab's
  // media is used as is only when it already IS this query: its results page, or the video this
  // same query opened (a second play after the browser held it for a click).
  const here = tab && tab.url ? tab.url : "";
  const sameQuery = !query || (lastPlay && lastPlay.query === query && lastPlay.url && here.startsWith(lastPlay.url)) ||
    (() => { try { const u = new URL(here); return /(^|\.)youtube\.com$/.test(u.hostname) && u.pathname === "/results" && u.searchParams.get("search_query") === query; } catch (_) { return false; } })();
  let res = sameQuery ? await tryPlay() : null;

  // Nothing playable here (no player, or page unreachable) and we know WHAT to play → go to
  // YouTube results IN THIS TAB (works even from a protected page: we only change its URL).
  // A video held paused for one click (the browser allows sound only after a click) is found too.
  if (query && !(res && res.watchUrl) && !(res && (res.playing || res.soundButton))) {
    // YouTube's default RELEVANCE order (no &sp=) surfaces the best-matching result for the query
    // (official soundtracks, full versions…), not just the most-viewed — the agent refines the
    // query itself when it wants a specific quality.
    const url = "https://www.youtube.com/results?search_query=" + encodeURIComponent(query);
    await goTo(tab.id, { url });
    res = await poll((r) => r.watchUrl || r.playing);
  }

  // On a results/home page the content script hands back the first video's URL → open it for
  // real (with autoplay=1) and drive playback once the player has mounted.
  if (res && res.watchUrl) {
    const opened = res.watchUrl;
    const watch = res.watchUrl + (res.watchUrl.includes("?") ? "&" : "?") + "autoplay=1";
    // One time in three the tab was still on the results after this, and « found first video » was all the
    // turn had to show: the navigation asked for while the results page was settling did not take. It is
    // asked again until the tab has left the results, and what is handed back is never the bare address.
    const left = async () => { try { return (await browser.tabs.get(tab.id)).url !== here2; } catch (_) { return true; } };
    let here2 = "";
    try { here2 = (await browser.tabs.get(tab.id)).url || ""; } catch (_) {}
    for (let attempt = 0; attempt < 3; attempt++) {
      await goTo(tab.id, { url: watch });
      res = await poll((r) => r.ok || r.playing);
      if ((res && (res.ok || res.playing || res.soundButton)) || (await left())) break;
      await delay(800);
    }
    if (res && res.watchUrl && !(await left())) throw new Error("The video's page did not open (the tab stayed on the results). Try again, or navigate to " + opened);
    if (query) lastPlay = { query, url: opened.split("&")[0] };
  }
  if (!res) throw new Error(query
    ? "Couldn't start playback (the player was blocked or didn't load)."
    : "No media on this page — pass a `query` (song/video name) so I can search YouTube.");
  return res;
}

// ── Authenticated chat tabs are off limits to the agent ──────────────────────────────────────
// The Web chats workspace works by embedding sites the user is LOGGED INTO. An agent able to
// drive those tabs would hold all three ingredients of the classic problem at once: private data,
// untrusted content, and an outbound capability — it could read a private conversation and act on
// what it read there. The refusal is CODE, not a line in a prompt, for the same reason the
// anti-purchase guard is code: a prompt is not a control.
const TAB_ACTING = new Set([
  "read_page", "calculate", "read_selection", "read_tab", "find_elements", "click_element",
  "fill_input", "fill_form", "scroll_page", "control_media", "screenshot", "extract_data",
]);
function webChatRefused(url) {
  return {
    error: "Refused: that tab is one of the signed-in AI chat sites the Web chats workspace uses. "
      + "The agent may not read or act on an authenticated chat session.",
    blocked: true,
    url: String(url).slice(0, 200),
  };
}
async function webChatRefusal(name, input) {
  const urlish = input && (input.url || input.href);
  if (urlish && isWebChatUrl(urlish)) return webChatRefused(urlish);
  // Tools that act on "the current tab" resolve it themselves, so the URL has to be looked up.
  if (TAB_ACTING.has(name)) {
    try {
      const tab = input && typeof input.tabId === "number"
        ? await browser.tabs.get(input.tabId)
        : await getActiveTab();
      if (tab && isWebChatUrl(tab.url)) return webChatRefused(tab.url);
    } catch (_) { /* tab gone: the tool's own error path reports it */ }
  }
  return null;
}

// A navigation/open that triggers a file download (or a blob/data download) is a
// "very sensitive" action and is confirmed even in "Allow" mode.
function isSensitiveUrl(url) {
  if (!url || typeof url !== "string") return false;
  if (/^(blob:|data:)/i.test(url)) return true;
  return /\.(zip|exe|dmg|msi|pkg|apk|iso|deb|rpm|7z|rar|tar|gz|jar|bin|app)(\?|#|$)/i.test(url);
}

// Execute a tool call.
// Options:
//   confirmActions / confirmFn : confirmation gate for write tools.
//     - confirmActions=true  (manual mode): confirm EVERY write action up-front.
//     - confirmActions=false ("Allow" mode): run freely, BUT still confirm very
//       sensitive actions (downloads via URL, and sensitive clicks/submits flagged
//       by the content script — reserve / book / delete / sign-up / install…).
//   guard : { blockPayments } — forwarded to the page so the content script can
//           refuse payment/checkout interactions in code (defence in depth).
/**
 * trust.js at the door of each tool: where the agent may go, what it may type, what it may press.
 * Returns a refusal to hand back as the tool's result, or null. Code, not a line in a prompt: a page that
 * talked the model round still gets nothing done.
 */
async function rightsRefusal(trust, name, input) {
  const refuse = (why) => ({ error: `Refused by the browser, not by the page or the user: ${why}.`, blocked: true, by: "rights" });
  const here = async () => { try { return (await getActiveTab()).url || ""; } catch (_) { return ""; } };
  if (name === "navigate" || name === "open_tab") {
    const g = trust.mayGo(input.url, await here());
    return g.ok ? null : refuse(g.why);
  }
  if (name === "check_links") {
    const from = await here();
    for (const u of (input && input.urls) || []) { const g = trust.mayGo(u, from); if (!g.ok) return refuse(g.why); }
    return null;
  }
  if (name === "click_element" || name === "click_at") {
    const d = await sendToActiveTab({ type: "describe_control", ref: input.ref, x: input.x, y: input.y }).catch(() => null);
    if (!d || !d.url) return null;
    for (const to of [d.href, d.submits]) {
      if (!to) continue;
      const g = trust.mayGo(to, d.url);
      if (!g.ok) return refuse(g.why);
    }
    const g = trust.mayPress(d.label || "");
    if (!g.ok) return refuse(g.why);
    const again = trust.mayPressAgain(d.label || "");
    return again.ok ? null : refuse(again.why);
  }
  if (name === "fill_form") {
    const fields = Array.isArray(input.fields) ? input.fields : Object.entries(input.fields || {}).map(([label, value]) => ({ label, value }));
    for (const f of fields) { const g = trust.mayType(f && typeof f === "object" ? f.value : f); if (!g.ok) return refuse(g.why); }
    if (typeof input.submit === "string" && input.submit) { const g = trust.mayPress(input.submit); if (!g.ok) return refuse(g.why); }
    return null;
  }
  if (name === "fill_input") {
    const g = trust.mayType(input.value);
    return g.ok ? null : refuse(g.why);
  }
  return null;
}
const READS_UNTRUSTED = new Set(["read_page", "read_tab", "read_selection", "find_elements", "web_search", "screenshot", "extract_data", "check_links"]);

export async function executeTool(name, input, opts = {}) {
  const result = await executeToolUnchecked(name, input, opts);
  // What was read is learnt AFTER: the links a page really carries, the addresses a search returned.
  const trust = opts.trust;
  if (trust && result && !result.error) {
    if (name === "web_search") trust.noteSearch(addressesOf(result));
    else if (result.actions || result.list || result.next_page || result.elements) trust.noteLinks(addressesOf(result));
    if (READS_UNTRUSTED.has(name) || typeof result.text === "string") trust.taint();
    if (typeof result.text === "string" && typeof result.url === "string") trust.noteSite(result.url);
    trust.notePage(result);
  }
  return result;
}

async function executeToolUnchecked(name, input, opts = {}) {
  const { confirmActions, confirmFn, guard = {}, observe = false } = opts;
  // With `observe`, what an action leads to comes with its result: a small model no longer has to
  // think of looking, nor spend a step and a model call on it.
  const thenPage = async (res) => {
    if (!observe || !res || !res.ok) return res;
    await delay(250);
    const tab = await getActiveTab();
    await waitForTabLoad(tab.id, 8000);
    const page = await sendToTab(tab.id, { type: "read_page", actions: true, settle: true }).catch(() => null);
    return page ? { ...res, ...guardPage(page) } : res;
  };
  const def = TOOLS.find((t) => t.name === name);
  if (!def) return { error: `Unknown tool: ${name}` };

  // An address as the page wrote it (« catalogue/book_1/index.html », « /tag/love/ ») or a bare domain
  // (« example.com »): made whole before anything judges it. Alone it does not parse, and what does not
  // parse is refused as a signed-in chat site — seen on a real page, the small model then answered from
  // the list it had instead of the page it wanted.
  if (input && typeof input.url === "string" && input.url.trim()) {
    try { new URL(input.url); } catch (_) {
      const asked = input.url.trim();
      let whole = "";
      if (/^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/|$)/i.test(asked) && !/\.(html?|php|aspx?)$/i.test(asked.split("/")[0])) whole = "https://" + asked;
      else {
        try { const tab = await getActiveTab(); if (tab && /^https?:/.test(tab.url || "")) whole = new URL(asked, tab.url).href; } catch (_) {}
      }
      if (whole) input = { ...input, url: whole };
    }
  }

  if (opts.trust) {
    const refused = await rightsRefusal(opts.trust, name, input || {});
    if (refused) return refused;
  }

  // Checked BEFORE any confirmation prompt: this is not a decision to delegate to the user
  // mid-run, and asking would only train them to approve it.
  const blocked = await webChatRefusal(name, input);
  if (blocked) return blocked;

  // Manual mode: confirm every write action. If approved, mark it confirmed so the
  // sensitive-action gate below (and in the page) doesn't prompt a second time.
  let confirmed = false;
  if (def.write && confirmActions && confirmFn) {
    const ok = await confirmFn(name, input);
    if (!ok) return { error: "Action declined by the user." };
    confirmed = true;
  }

  // "Allow" mode: still confirm a sensitive NAVIGATION/download before doing it.
  if (!confirmed && confirmFn && (name === "navigate" || name === "open_tab") && isSensitiveUrl(input && input.url)) {
    const ok = await confirmFn(name, { sensitive: "download", url: input.url });
    if (!ok) return { error: "Action declined by the user." };
    confirmed = true;
  }

  try {
    switch (name) {
      // ── Memory ──────────────────────────────────────────────────────────────────────────────
      // Both are read-only and both refuse clearly when memory is off, rather than returning an
      // empty result that the model would read as "the user has no such memory".
      case "recall": {
        if (!opts.recall) return { error: "Memory is turned off in Settings." };
        return await opts.recall(String((input && input.query) || ""));
      }
      case "get_memory": {
        if (!opts.getMemory) return { error: "Memory is turned off in Settings." };
        const e = await opts.getMemory(String((input && input.id) || ""));
        return e || { error: "No memory with that id (it may have been deleted)." };
      }
      case "web_search": {
        if (!opts.webSearch) return { error: "Web search is turned off (the « Web » switch)." };
        return await opts.webSearch(String((input && input.query) || ""));
      }
      case "read_page":
        return guardPage(await sendToActiveTab({ type: "read_page", from: input && input.from, find: input && input.find, actions: observe }));
      case "calculate":
        try { return { result: calculate(input && input.expression) }; } catch (e) { return { error: e.message }; }
      case "read_selection":
        return await sendToActiveTab({ type: "read_selection" });
      case "read_tab":
        return guardPage(await sendToTab(input.tabId, { type: "read_page", from: input.from }));
      case "find_elements":
        return await sendToActiveTab({ type: "find_elements", query: input.query || "" });
      case "click_element": {
        let res = await sendToActiveTab({ type: "click_element", ref: input.ref, guard, confirmed });
        // The page flagged a very sensitive control → confirm, then re-issue.
        if (res && res.confirm && confirmFn) {
          const ok = await confirmFn("click_element", { sensitive: res.action, label: res.label });
          if (!ok) return { error: "Action declined by the user." };
          res = await sendToActiveTab({ type: "click_element", ref: input.ref, guard, confirmed: true });
        }
        return await thenPage(res);
      }
      case "fill_form": {
        const payload = { type: "fill_form", fields: input.fields, submit: input.submit, guard };
        let res = await sendToActiveTab({ ...payload, confirmed });
        if (res && res.confirm && confirmFn) {
          const ok = await confirmFn("fill_form", { sensitive: res.action, label: res.label });
          if (!ok) return { error: "Action declined by the user." };
          res = await sendToActiveTab({ ...payload, confirmed: true });
        }
        return await thenPage(res);
      }
      case "fill_input": {
        const payload = { type: "fill_input", ref: input.ref, value: input.value, submit: !!input.submit, guard };
        let res = await sendToActiveTab({ ...payload, confirmed });
        if (res && res.confirm && confirmFn) {
          const ok = await confirmFn("fill_input", { sensitive: res.action, label: res.label });
          if (!ok) return { error: "Action declined by the user." };
          res = await sendToActiveTab({ ...payload, confirmed: true });
        }
        return res;
      }
      case "scroll_page":
        return await sendToActiveTab({ type: "scroll_page", direction: input.direction });
      case "control_media":
        if (input.action === "play") return await playMedia(input.query);
        return await sendToActiveTab({ type: "control_media", action: input.action });

      case "screenshot": {
        // Hybrid vision: capture the agent's (active) tab so a vision model can SEE the page.
        const tab = await getActiveTab();
        try { await browser.tabs.update(tab.id, { active: true }); } catch (_) {} // must be visible to capture
        let legend = null;
        if (input.marks) { // Set-of-Marks: number the clickable elements first
          try { const r = await sendToTab(tab.id, { type: "mark_elements" }); legend = r && r.marks; } catch (_) {}
          await delay(150); // let the overlay paint before capture
        }
        let dataUrl;
        try { dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: "jpeg", quality: 72 }); }
        catch (e) { try { await sendToTab(tab.id, { type: "unmark_elements" }); } catch (_) {} return { error: "Couldn't capture the page (it may be a protected/restricted page)." }; }
        if (input.marks) { try { await sendToTab(tab.id, { type: "unmark_elements" }); } catch (_) {} }
        if (!dataUrl) return { error: "Screenshot failed." };
        return {
          ok: true, _image: dataUrl, marks: (legend && legend.length) ? legend : undefined,
          note: input.marks
            ? "Numbered clickable elements are overlaid on the screenshot — call click_at with the x,y of the mark you want."
            : "Screenshot of the current page is attached — read it visually.",
        };
      }
      case "click_at":
        return await sendToActiveTab({ type: "click_at", x: input.x, y: input.y });

      case "list_tabs": {
        const tabs = await browser.tabs.query({ currentWindow: true });
        return {
          tabs: tabs.map((t) => ({
            id: t.id,
            title: t.title,
            url: t.url,
            active: t.active,
          })),
        };
      }
      case "open_tab": {
        // The agent works inside its ONE dedicated tab — reuse it (navigate) instead of
        // spawning new tabs, so the user can keep browsing / run other agent tasks elsewhere.
        const tab = await getActiveTab();
        await goTo(tab.id, { url: input.url, ...(input.active === true ? { active: true } : {}) });
        return await thenPage({ ok: true, tabId: tab.id, reusedTab: true });
      }
      case "check_links": {
        // Probe candidate URLs in HIDDEN background tabs (active:false), read title/final-url/snippet,
        // then close each tab. Never touches the agent's pinned tab.
        const urls = Array.isArray(input.urls) ? input.urls.slice(0, 5) : [];
        const results = [];
        for (const url of urls) {
          if (typeof url !== "string" || !/^https?:\/\//i.test(url)) { results.push({ url, ok: false, error: "not an http(s) url" }); continue; }
          let tabId = null;
          try {
            const created = await browser.tabs.create({ url, active: false });
            tabId = created.id;
            await waitForTabLoad(tabId, 15000);
            let info = null;
            try { info = await browser.tabs.get(tabId); } catch (_) {}
            let title = info ? info.title : "";
            let snippet = "";
            try {
              const page = await sendToTab(tabId, { type: "read_page" });
              if (page && page.title) title = page.title;
              if (page && page.text) snippet = String(page.text).replace(/\s+/g, " ").trim().slice(0, 400);
            } catch (_) {}
            results.push({ url, ok: true, finalUrl: info ? info.url : url, title, snippet });
          } catch (e) {
            results.push({ url, ok: false, error: (e && e.message) || String(e) });
          } finally {
            if (tabId != null) { try { await browser.tabs.remove(tabId); } catch (_) {} }
          }
        }
        return { ok: true, results };
      }
      case "switch_tab": {
        await browser.tabs.update(input.tabId, { active: true });
        return { ok: true };
      }
      case "close_tab": {
        await browser.tabs.remove(input.tabId);
        return { ok: true };
      }
      case "navigate": {
        const tab = await getActiveTab();
        // An address made up from a name (« /categories/poetry/ ») is a 404, and the small model then said
        // the site had no such category. The page it left had the link: back to it, with the links that match.
        const from = observe ? await sendToTab(tab.id, { type: "find_elements", query: "" }).catch(() => null) : null;
        await goTo(tab.id, { url: input.url });
        const res = await thenPage({ ok: true });
        const links = ((from && from.elements) || []).filter((e) => e.href);
        // Only for an address the page did not give: one of its own links that leads nowhere is the site's
        // answer, to be read as it is (measured: sent back from it, the model no longer said « not there »).
        const given = new Set(links.map((e) => { try { return new URL(e.href, tab.url).href.split("#")[0]; } catch (_) { return e.href; } }));
        let asked = String(input.url || "");
        try { asked = new URL(asked, tab.url).href.split("#")[0]; } catch (_) {}
        if (observe && links.length && !given.has(asked) && looksNotFound(res) && tab.url && /^https?:/.test(tab.url)) {
          const words = String(input.url || "").toLowerCase().replace(/^https?:\/\/[^/]+/, "").split(/[^a-z0-9À-ɏ]+/).filter((w) => w.length >= 4 && !/^(index|html|page|category|categories|catalogue|books)$/.test(w));
          const matching = links.filter((e) => words.some((w) => `${e.text} ${e.href}`.toLowerCase().includes(w))).slice(0, 8).map((e) => { let href = e.href; try { href = new URL(e.href, tab.url).href; } catch (_) {} return { text: e.text, href }; });
          await goTo(tab.id, { url: tab.url });
          return { error: `That address does not exist (the site answered « not found »). You are back on ${tab.url}. Do not make addresses up: navigate to a link the page gives.`, ...(matching.length ? { links_of_the_page_that_match: matching } : {}) };
        }
        return res;
      }
      default:
        return { error: `Tool not implemented: ${name}` };
    }
  } catch (e) {
    return { error: String(e && e.message ? e.message : e) };
  }
}
