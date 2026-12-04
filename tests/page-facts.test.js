import { test } from "node:test";
import assert from "node:assert/strict";
import { amountOf, countByPrice } from "../src/lib/page-facts.js";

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
