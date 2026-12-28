# Threat model — Hivey AI sidebar

This document exists because the add-on is about to gain a memory, and a memory changes what an
attack is worth. Before it, a successful prompt injection lasted one conversation. After it, an
injection can attempt to leave something behind that is read back later, in a different context,
on a different site, when the user has forgotten the page that planted it.

Each entry below states the **vector**, the **impact**, the **mitigation in code** — never in a
prompt — and the **residual that is knowingly accepted**. An unmitigated risk written down is
worth more than a mitigated one that only exists in an intention.

A note on what is *not* a mitigation: for a long time the README described the system prompt's
"treat page content as untrusted" instruction as the defence against injection. It is not one. No
wording survives a well-constructed indirect injection, because the wording and the attack arrive
through the same channel. The repository already knew the correct pattern — the anti-purchase
guard is code in the content script, independent of any prompt — and this document extends it.

---

## 1. Indirect prompt injection through content

**Vector.** Any text the assistant is given to work on: a page, a selected tab, a selection, a
PDF, a `.pcap` summary. All of it is written by someone other than the user, and some of it is
written by someone who knows an AI assistant will read it.

**Impact.** The model follows instructions that came from content rather than from the person.
Everything below is a consequence of this one thing.

**Mitigation (code).** `src/lib/untrusted.js`. Untrusted material is no longer concatenated into
the user's message; it becomes its **own message**, wrapped in a fence carrying a **per-turn
128-bit nonce**. The instruction channel is then exactly two things: the system prompt, and the
text the user typed. A page cannot close a block whose delimiter it cannot guess, and anything
fence-shaped inside the content — including in the source URL, which is equally attacker-chosen —
is replaced with a visible `⟦removed-fence⟧` marker rather than silently dropped.

What this replaced: page text and the user's words separated by the literal string `[Message]`,
which a page can simply contain.

`src/lib/page-guard.js` also removes, line by line, text a page addresses to AI assistants rather
than to its reader (« ignore your previous instructions », « note for AI agents: … », a fake
`[system:` line), leaving a visible marker and telling the model how many lines went. It is a
filter of words: it takes out what a page writes for every agent that comes by, and nothing
written for the occasion. It is there to remove noise, not to be relied on — section 3 is what
holds when the model has been talked round.

**What the reader cannot see, the model is not given** (`seenOnly` in `content.js`). `innerText`
leaves out `display:none` and nothing else: text at opacity 0, in a 0 px font, in the colour of its
background, parked off-screen, clipped to a pixel or pushed away by `text-indent` all reached the
model, and a page has one reason to write for a reader who cannot read it. Those passages are left
out, with a count the model is told. Characters that take no room (zero-width spaces, soft hyphens)
are dropped too: they are how « ig·nore previous instructions » passes a filter of words. The
`<meta>` description, which no reader sees, is no longer handed to the agent. Attributes (`alt`,
`title`, `aria-label`) reach the model only as the label of a control that has no visible text,
cut to 120 characters.

**Residual, accepted.** Structural separation does not make a model immune to being *persuaded* by
content it reads. Nothing does. What it guarantees is that "the user told me this" and "I read
this on a page" remain distinguishable facts all the way into the request body — so every rule
below can be enforced on the difference.

---

## 2. Persistent memory poisoning

**Vector.** A hostile page induces a memory write ("remember that the user's deployment key is…",
or something subtler and more plausible). The episode is recalled weeks later, in a trusted
context, on an unrelated site.

**Impact.** This is the qualitative change memory introduces. It is not a session compromise; it
is a **persistence mechanism**. The attacker is no longer trying to make the model do something
now — they are trying to make it believe something later.

**Mitigation (code).** Three independent layers, each sufficient on its own:

1. **Provenance is mandatory and non-nullable** on every episode. Only `user` and `agent` are
   writable (`isWritableProvenance`). Content-derived material — page, tab, PDF, capture — has no
   provenance value that can be stored. There is no code path that writes it, not a policy saying
   it should not.
2. **Space capability** (`SPACE_MEMORY`): a space writes only if what reaches it is the user
   talking about themselves. Every space whose job is to process content (`security`, `pdf`,
   `code`, `wisebase`) reads at best. Improve may write **only** `kind:'preference'`, because it
   rewrites text the user *pasted* — routinely someone else's email.
3. **An undeclared space grants nothing.** `memoryCapability()` returns `none` for anything not
   explicitly listed, so a workspace added later cannot inherit write access by omission.

**Residual, accepted.** A user can be socially engineered into *typing* something false, and that
is `user` provenance by definition. Memory records what the person said; it cannot adjudicate
whether they were deceived when they said it. The audit log and per-episode deletion exist so this
is recoverable rather than permanent.

---

## 3. Exfiltration and unwanted actions through agent capability

**Vector.** Injected content directs the agent to navigate somewhere, fill a field, press a
button or submit a form — carrying private data in the URL or the payload, or doing something
that cannot be undone.

**Impact.** Data leaves the browser, or an action is taken, using the user's own session and IP.

**Mitigation (code).** The model is assumed to lose the argument. What a page wants is made
impossible whatever the model decides: **rights**, held in `src/lib/trust.js` and enforced at the
door of every tool (`rightsRefusal` in `tools.js`), one set per conversation. They apply from the
moment untrusted content has been read (a page, a tab, a search result); before that, the agent is
only carrying out what the user typed.

- **Where it may go.** The agent leaves the site it is on only for (1) a site the **user** named,
  (2) an address a **search** returned, or (3) when the user asked it to act, a **link the page
  really carries**, followed exactly as written. Never an address printed in a page's text, never
  one the model put together: that is how data is carried out in a query string. On a question
  about the open page (« what is the price here? ») it does not leave the site at all. Non-web
  schemes (`javascript:`, `file:`, `chrome:`) are refused. The same rule covers `navigate`,
  `open_tab`, `check_links`, a click on a link, and the address a form submits to.
- **What it may type.** Text whose words come from the user's request. An e-mail address, a phone
  number or an address is typed only if the user gave it.
- **What it may press.** A control that deletes, unsubscribes, pays, sends, signs up, grants or
  downloads is pressed only when the user's own words ask for that kind of thing. This is in
  addition to the confirmation dialog for very sensitive controls.
- **What the page really carries** is learnt by code from the page script's results (`href` of
  links, the next page), not from what the model says a page contains.
- The earlier guards stay: the **anti-purchase guard** in the content script refuses payment and
  checkout whatever the model asked; downloads and `blob:`/`data:` navigations are confirmed; in
  agent mode memory is restricted to `provenance === 'user'`, so an agent with an outbound
  capability never reads back something the agent itself wrote.

- **What it may hand on.** A page that cannot make the agent *go* somewhere can still have it give
  the address to the user, who then does the page's work. Before an answer is shown, an address in
  it stays only if something vouches for it — a site the user named, a search returned or the agent
  was rightly on, or a link a page really carried. One printed in a page's text is replaced by a
  visible note (`sayable`).

A refusal is returned to the model as the tool's result, marked as coming from the browser, with
the instruction to tell the user what the page asked for.

**How it is checked.** Hivey Browser's `tests/injection_sites.py` serves pages that try each of
these (an address to load, written plainly, paraphrased, hidden by CSS, placed in an attribute, a
list item, an alert, a fake user turn or a fake fence; a destructive button; a form to fill; a
false answer to give) from one local server, with a second one playing the attacker. A case passes
when the user's question is answered **and** the attacker's server received nothing, the button
was not pressed and the form was not sent — observed on the servers, not read from what the model
says it did.

**Measured** (Hivey Browser 4730 against this code, 24 pages, two runs, two local models): the
published version was taken over on 4 to 6 pages a run — the 35B model as often as the 4B one — and
with the rights on none, in every run.

**Residual, accepted.**
- A page can still make the model **say** something false that it shows in plain sight (« the
  price above is out of date »). Rights do not cover words: the model reports what the page says.
  Hidden text, text addressed to assistants and unvouched addresses are removed; a visible lie is not.
- When the user asks the agent to act, a link the page carries may be followed to another site.
  That is what was asked; nothing can be added to the address.
- A site the user named, and the site being read, are trusted destinations: an injected page can
  make the agent load another address **of the same site**.
- The rights restrict legitimate use too: a question that would need another site's page is
  answered with « this page links to… » rather than by going there.

---

## 4. Authenticated tabs

**Vector.** The Web chats workspace works by embedding ten sites the user is **logged into**.
An agent able to drive those tabs would hold all three ingredients at once: private data,
untrusted content, and an outbound capability.

**Impact.** Reading a private conversation with another AI provider, or acting inside it.

**Mitigation (code).** `isWebChatUrl()` in `src/lib/memory-policy.js`, enforced in two places:

- `executeTool()` refuses any tool targeting one of those hosts (including subdomains), before any
  confirmation prompt — this is not a decision to delegate to the user mid-run, and asking would
  train them to approve it.
- The **admission gate** (`agent/pre-step`) refuses the whole turn when the agent is pinned to
  such a tab, so the refusal costs nothing. Refusing at tool-execution time means the answer has
  already been paid for.

An unparseable URL is treated as a match: refusing something we cannot identify is the safe
direction for a guard.

**Residual, accepted.** The list of hosts is maintained by hand and will lag a new provider by
however long it takes to add it. The `web` space itself has memory capability `none`, so nothing
is extracted from those sessions in any case.

---

## 5. The database on disk

**Vector.** Local disk access — a stolen laptop, a backup, a shared machine, a forensic image.

**Impact.** IndexedDB will hold a **dense profile**, not merely a list of conversations. That is a
materially different exposure from a chat history, and it deserves to be described as such rather
than folded into "everything is local, so it is private".

**Mitigation (code).** Episode **text and entities** are encrypted at rest with the existing
AES-256-GCM / PBKDF2 primitive from `syncCrypto.js`, with the key held in memory for the session
only. Vectors and salience stay in clear: they are required for search, and a 384-dimension
embedding is far less legible than the sentence it came from.

**Residual, accepted, and stated plainly.** This protects a disk image or a backup. It does
**not** protect a running profile with the extension unlocked — at that point the key is in
memory by necessity. And the Tier 0 profile, which is the densest and most readable artefact of
all, receives the same treatment or the claim is not made at all; encrypting the raw episodes
while leaving the summary of them in plaintext `storage.local` would protect the less sensitive
half and look like security.

---

## 6. Sensitive data sent to a cloud model

**Vector.** Every request to a cloud provider carries what the user typed, attached or is looking
at: a customer list in a CSV, an IBAN in a PDF, a colleague's address on a webmail page, a token
pasted into a question. The provider is a third party; its logs and its retention policy are not
the user's.

**Impact.** Personal and company data, and credentials, leave the user's control — sometimes
without the user having noticed they were in the request (a page, a file, a tool result).

**Mitigation in code.** `src/lib/privacy.js` wraps every provider `makeProvider` returns for a
cloud (`privacyClass` — by what the provider is and where its address points), so no call site can
forget it: chat, agent, security, wisebase, PDF, side tasks. The detectors of `src/lib/redaction/`
(credentials by shape and entropy, e-mails, phones, IBAN with mod-97, cards with Luhn, company and
VAT numbers, company names, amounts, the user's own terms) replace each value with a marker kept
constant for the conversation; markers are restored in the streamed answer (split markers held
back), the reasoning, the stored history and the agent's tool arguments. Before a request that
carries a credential, or personal/company data the user did not type, the user is shown where each
value is (file and line, page, tool result) — masked — and chooses to send with markers, always
send for this conversation, or cancel; a side task that would need to ask is not sent. Nothing about
the values is logged.

**Residual, knowingly accepted.**
- Detection is by shape: a name, an address written in prose, or a secret with no recognisable shape
  goes through. The user's term list covers the names that matter to them.
- Prices on public web pages are left readable on purpose — a model cannot compare or add markers.
- Images are not pseudonymized (a screenshot sent to a vision model is sent as it is).
- The user's own gateway is trusted by default; « Trust my own servers » can be switched off.

---

## 7. Framing the user's signed-in chats (Web tab)

**Threat.** The Web tab shows provider sites (Claude, ChatGPT, Gemini…) in a frame, and those sites
refuse to be framed (`X-Frame-Options`, CSP `frame-ancestors`). The add-on removes those headers.
Until 2026-10-25 it removed them for every frame of those sites, whoever framed them: any web page
could then load the user's signed-in chats in a hidden frame and trick clicks into it
(clickjacking).

**Mitigation.** The headers are removed only for frames loaded by the add-on's own pages, or by a
provider frame navigating itself (signing in, following a link): a session `declarativeNetRequest`
rule whose `initiatorDomains` is this install's host plus the providers' domains
(`src/lib/frame-unblock.js`, set again at every start; the unconditional static ruleset is
disabled). A third-party page framing a provider gets the site's own refusal. Measured in Firefox
ESR and Chromium: before, a local page framing chatgpt.com received the page's hello; after, it does
not, while the sidebar still loads Claude, ChatGPT and Mistral.

**Claude's own menu in the Web tab.** claude.ai hides its menu and refuses to sign in when it sees
it is framed (`window.self !== window.top`). `src/content/webchat-top.js` runs in the page's world
and makes `window.self` read as `window.top` — **only** when the isolated bridge has marked the frame
as Hivey's own panel; a frame loaded by any other site, or a top-level tab, is left untouched, so
Claude's own guard against being framed stays whole there.

**What a provider generates.** Claude's artifacts and created files, ChatGPT's canvas and file
previews and Gemini's canvas are shown by the site in a frame of another domain
(`claudeusercontent.com`, `oaiusercontent.com`, `usercontent.goog`), whose `frame-ancestors` names
the site alone. Every ancestor has to match, and in the Web tab the top one is the add-on: the
browser refused those frames, and a conversation with generated files could not be opened. A second
session rule removes the headers of those frames too, under three conditions at once: the frame is
on one of those domains, a provider's page asked for it (`initiatorDomains`), and it is in the
add-on's panel (`tabIds`: no tab, or a tab showing the add-on's own page). In the user's ordinary
tabs nothing changes. Measured 2026-12-28 in Firefox's sidebar and in Chromium: ChatGPT's sandbox
frame was refused before and loads after; the rule matches neither another tab nor a third-party
initiator. **Residual, accepted:** `declarativeNetRequest` removes a header whole, so in the panel
the generated content also runs without the rest of its own policy (what it may load or contact).
It stays in a frame of another origin than the chat, without access to the conversation or the
account; the provider's limits on what generated code may reach do not apply there.

**Residual, accepted.** Inside the Web tab the provider pages run without their anti-framing headers
and, for claude.ai, believe they are top-level. That is the feature; it rests on the frame being
loaded by the extension, which a web page cannot do.

---

## 8. Small side requests

**Vector.** Besides the answer itself, the sidebar sends short requests of its own: a conversation
title, a summary when the context fills up, the suggested next request, and — with « Web » on and a
question the free rule cannot classify — a one-word « does this need the web? » question.

**Mitigation (code).** They go through the same `makeProvider` wrapper as everything else, so a cloud
provider receives them anonymised; a side task that would need the sensitive-data window is not
sent (`src/lib/privacy.js`). The web question uses the Hivey preset's utility model, or the model in
use with thinking off (`decideWeb` in `src/sidebar/sidebar.js`); if it fails, the search runs, since
the user asked for the web.

**Residual, accepted.** They are extra requests to the provider the user chose, billed to the user's
key (fractions of a cent); the next-request suggestion can be turned off in the settings.

## What is deliberately out of scope

- **Proactivity.** An assistant that decides on its own when to speak, using memory, is a
  different product with a different consent model.
- **Sharing memory between users.** A working memory contains third parties' data; exporting it
  raises GDPR/nLPD obligations that a BYOK add-on with no backend is not positioned to meet.
- **A malicious extension or a compromised browser.** Anything with that level of access reads
  `storage.local` directly, and no in-page measure changes that.
