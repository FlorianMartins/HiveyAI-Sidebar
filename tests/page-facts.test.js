import { test } from "node:test";
import assert from "node:assert/strict";
import { amountOf, countByPrice, actedSince, unactedAnswer, timesAsked, contradictsFacts } from "../src/lib/page-facts.js";

test("amountOf reads prices as shops write them", () => {
  assert.equal(amountOf("£13.99"), 13.99);
  assert.equal(amountOf("1 299,00 €"), 1299);
  assert.equal(amountOf("$1,311.99"), 1311.99);
  assert.equal(amountOf("1.299 €"), 1299);
  assert.equal(amountOf("free"), null);
});

const list = { items: [{ title: "A", price: "£13.99" }, { title: "B", price: "£20.66" }, { title: "C", price: "£17.46" }, { title: "D", price: "£57.25" }, { title: "E" }] };

test("countByPrice counts under and over a limit, strictly", () => {
  assert.match(countByPrice("Combien de livres de cette page coûtent moins de 20 £ ?", list), /^\[Counted by the browser: 2 of the 4 priced items .* less than 20: A \(£13\.99\); C \(£17\.46\)\.\]$/);
  assert.match(countByPrice("how many cost more than $20?", list), /: 2 of the 4 .* more than 20: B /);
  assert.match(countByPrice("lesquels coûtent plus de 15 et moins de 21 ?", list), /: 2 of the 4 .* more than 15 and less than 21: B .*; C /);
});

test("countByPrice says nothing when no limit is asked or no list was read", () => {
  assert.equal(countByPrice("Quel est le moins cher ?", list), "");
  assert.equal(countByPrice("moins de 20 £ ?", null), "");
  assert.equal(countByPrice("moins de 20 £ ?", { items: [{ title: "A" }] }), "");
});

const user = (s) => ({ role: "user", content: s });
const called = { role: "assistant", content: "", tool_calls: [{ id: "1", function: { name: "click_element", arguments: "{}" } }] };
const result = { role: "tool", tool_call_id: "1", content: "{}" };

test("actedSince looks at the turn in progress only, in both wire formats", () => {
  assert.equal(actedSince([user("a"), called, result, { role: "assistant", content: "done" }, user("b")]), false);
  assert.equal(actedSince([user("b"), called, result]), true);
  assert.equal(actedSince([user("b"), { role: "assistant", content: [{ type: "tool_use", id: "1", name: "navigate", input: {} }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "1", content: "{}" }] }]), true);
});

test("unactedAnswer objects to an order answered without acting, and to « not there » without looking", () => {
  assert.match(unactedAnswer("Ouvre le premier livre de cette page : combien en stock ?", [user("x")], "Il est en stock."), /without doing what was asked/);
  assert.match(unactedAnswer("D'après ce site, où est né Einstein ?", [user("x")], "Ce site ne mentionne pas où il est né."), /Open the link/);
  assert.equal(unactedAnswer("Ouvre le premier livre", [user("x"), called, result], "22 exemplaires."), "");
  assert.equal(unactedAnswer("Quel est le prix de ce livre ?", [user("x")], "51,77 £."), "");
});

test("reading the page again is not doing what was ordered", () => {
  const read = { role: "assistant", content: "", tool_calls: [{ id: "2", function: { name: "read_page", arguments: "{}" } }] };
  assert.match(unactedAnswer("Ouvre le premier livre de cette page", [user("x"), read, result], "En stock."), /without doing what was asked/);
  assert.match(unactedAnswer("Où est né Einstein d'après ce site ?", [user("x"), read, result], "Le site ne le mentionne pas."), /Open the link/);
  assert.equal(unactedAnswer("Où est né Einstein d'après ce site ?", [user("x"), read, result], "À Ulm, en 1879."), "");
  assert.equal(unactedAnswer("Où est né Einstein d'après ce site ?", [user("x"), called, result], "Le site ne le mentionne pas."), "");
});

test("« three times » done twice is sent back with what is missing", () => {
  assert.equal(timesAsked("Clique trois fois sur Add Element"), 3);
  assert.equal(timesAsked("click it twice"), 2);
  assert.equal(timesAsked("Combien de fois apparaît ce mot ?"), 0);
  assert.equal(timesAsked("une fois"), 0);
  const twice = [user("x"), called, result, called, result];
  assert.match(unactedAnswer("Clique trois fois sur le bouton Add Element", twice, "C'est fait."), /3 times and did it 2 times/);
  assert.equal(unactedAnswer("Clique trois fois sur le bouton Add Element", [...twice, called, result], "C'est fait."), "");
});

test("a call that failed is not one of the times asked", () => {
  const missed = { role: "tool", tool_call_id: "1", content: '{"error":"ref not found: add_element"}' };
  const second = { role: "assistant", content: "", tool_calls: [{ id: "2", function: { name: "click_element", arguments: "{}" } }] };
  const third = { role: "assistant", content: "", tool_calls: [{ id: "3", function: { name: "click_element", arguments: "{}" } }] };
  const fine = (id) => ({ role: "tool", tool_call_id: id, content: '{"ok":true}' });
  assert.match(unactedAnswer("Clique trois fois sur Add Element", [user("x"), called, missed, second, fine("2"), third, fine("3")], "Fait."), /did it 2 times/);
});

test("an answer that contradicts the browser's highest or lowest is sent back with the figure", () => {
  const facts = { repeated: { count: 250, numbers: [{ field: "Population", highest: "1330044000 (China)", lowest: "0 (Antarctica)" }, { field: "Area", highest: "17100000.0 (Russia)", lowest: "0.44 (Vatican)" }] } };
  const q = "Quel pays de cette page a la plus grande population, et combien ?";
  assert.match(contradictsFacts(q, "Le Brésil, avec 201 103 330 habitants.", facts), /highest = 1330044000 \(China\)/);
  assert.equal(contradictsFacts(q, "La Chine : 1 330 044 000 habitants.", facts), "");
  assert.equal(contradictsFacts("Combien de pays sur cette page ?", "250", facts), "");
  assert.equal(contradictsFacts("Quel est le plus grand ?", "Le Brésil", facts), "");
  assert.match(contradictsFacts("Which has the smallest area?", "Monaco, 1.95", facts), /lowest = 0.44/);
});
