// Files attached in the Chat. Three things went wrong with them:
//   - every file was cut at 16 000 characters, whatever the model could read, and the model was not told;
//   - « Compare » sent the other model the typed words alone: it was asked about a PDF it never got;
//   - (the look) the compare window overflowed a narrow panel and its list of models opened behind it.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { attachmentBudget, fitAttachmentText, ATTACH_FILE_FLOOR } from "../src/lib/conversation.js";
import { buildTurn, contextKind, comparisonContext } from "../src/lib/untrusted.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const src = (f) => readFileSync(join(ROOT, f), "utf8");

test("an attached file takes what the model's window leaves it, never less than before", () => {
  assert.equal(attachmentBudget({ windowTokens: 128000, usedTokens: 0, files: 1 }), 256000, "half the window, at 4 characters a token");
  assert.equal(attachmentBudget({ windowTokens: 128000, usedTokens: 28000, files: 2 }), 100000, "shared between the files, after the conversation");
  assert.equal(attachmentBudget({ windowTokens: 8000, usedTokens: 0, files: 1 }), ATTACH_FILE_FLOOR, "a small window keeps the old share");
  assert.equal(attachmentBudget({ windowTokens: 0 }), ATTACH_FILE_FLOOR, "an unknown window keeps the old share");
  assert.equal(attachmentBudget({ windowTokens: 1000, usedTokens: 5000 }), ATTACH_FILE_FLOOR);
});

test("a file that fits is sent whole; a cut one says so to the model", () => {
  assert.equal(fitAttachmentText("abc", 10), "abc");
  const cut = fitAttachmentText("x".repeat(50), 20);
  assert.ok(cut.startsWith("x".repeat(20) + "\n"));
  assert.match(cut, /first 20 of its 50 characters/);
  assert.equal(fitAttachmentText(null, 10), "");
});

const turn = (id, untrusted, question) => {
  const built = buildTurn({ userText: "", untrusted }).messages.slice(0, -1);
  return [
    ...built.map((m, i) => ({ ...m, _turn: id, _context: untrusted[i].kind === "attached document" ? "document" : "page" })),
    { role: "user", content: question, _turn: id },
    { role: "assistant", content: "answer", _turn: id },
  ];
};

test("the other model of a comparison gets the attached files and the page of the last question", () => {
  const doc = { kind: "attached document", source: "a file you attached", text: "[Attached PDF: a.pdf (1 pages)]\nZEBRA" };
  const oldPage = { kind: "web page", source: "https://old.test/", text: "old page" };
  const page = { kind: "web page", source: "https://now.test/", text: "this page" };
  const history = [...turn("t1", [doc, oldPage], "what is in it?"), ...turn("t2", [page], "and here?")];
  const ctx = comparisonContext(history);
  assert.equal(ctx.length, 2);
  assert.match(ctx[0].content, /ZEBRA/, "the file attached two questions ago still goes along");
  assert.match(ctx[1].content, /this page/);
  assert.ok(!ctx.some((m) => /old page/.test(m.content)), "a page read for an earlier question does not");
  assert.deepEqual(Object.keys(ctx[0]), ["role", "content"], "plain messages: no private flag leaves");
});

test("what was taken out of the context, and a search's passages, are not carried into a comparison", () => {
  const doc = { kind: "attached document", source: "f", text: "SECRET" };
  const muted = turn("t1", [doc], "q1").map((m) => ({ ...m, _muted: true }));
  const web = { role: "user", content: "passages", _turn: "t2", _webContext: true };
  const history = [...muted, web, { role: "user", content: "q2", _turn: "t2" }];
  assert.deepEqual(comparisonContext(history), []);
  assert.deepEqual(comparisonContext([]), []);
  assert.deepEqual(comparisonContext(undefined), []);
});

test("a conversation saved before the flag existed is read from the fence itself; the same file is sent once", () => {
  const doc = { kind: "attached document", source: "f", text: "OLD FILE" };
  const [block] = buildTurn({ userText: "", untrusted: [doc], nonce: "ab".repeat(16) }).messages;
  assert.equal(contextKind({ role: "user", content: block.content }), "document");
  assert.equal(contextKind({ role: "user", content: "a question" }), "");
  assert.equal(contextKind({ role: "assistant", content: block.content }), "");
  const again = buildTurn({ userText: "", untrusted: [doc], nonce: "cd".repeat(16) }).messages[0];
  const history = [{ role: "user", content: block.content, _turn: "t1" }, { role: "user", content: "q", _turn: "t1" }, { role: "user", content: again.content }];
  assert.equal(comparisonContext(history).length, 1);
});

test("the sidebar hands those to the compared model, and sizes a file from the model's window", () => {
  const js = src("src/sidebar/sidebar.js");
  assert.match(js, /comparisonContext\(\[\.\.\.history, \.\.\.lastUserContext\]\)/);
  assert.match(js, /buildUserContent\(cmpContent, lastUserImgs, second\.providerId\)/, "the pictures too, in the compared provider's own format");
  assert.match(js, /takeAttachments\(attBudget\)/);
  assert.match(js, /fitAttachmentText\(a\.text, budget\)/);
});

test("the compare window fits a narrow panel and its list of models opens over it", () => {
  const css = src("src/sidebar/sidebar.css");
  const popup = /\.cmp-popup \{([^}]*)\}/.exec(css)[1];
  assert.ok(!/min-width/.test(popup), "a minimum width beats max-width: at 250 px the window ran out of the panel");
  assert.match(popup, /width: min\(300px, calc\(100vw - 16px\)\)/);
  const z = (re) => Number(re.exec(css)[1]);
  assert.ok(z(/\.cmp-combo-menu \{ z-index: (\d+)/) > z(/\.cmp-popup \{\s*position: fixed; z-index: (\d+)/), "the list is above the window it belongs to");
});

test("the browser's button is drawn from a picture that has a size of its own", () => {
  // With a viewBox alone, Firefox drew the mark squeezed to a third of its width (tab strip, toolbar).
  const js = src("src/sidebar/sidebar.js");
  const svg = /async function updateActionIcon\(\) \{[\s\S]*?'(<svg [^']*)'/.exec(js)[1];
  assert.match(svg, /viewBox="0 0 96 96"/);
  assert.match(svg, /width="96" height="96"/);
});
