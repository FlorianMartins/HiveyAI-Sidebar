import test from "node:test";
import assert from "node:assert/strict";
import { siteOf, sitesSaid, makeTrust, addressesOf } from "../src/lib/trust.js";

test("a site is the registrable name, a numbered host its port too", () => {
  assert.equal(siteOf("https://www.shop.example.co.uk/x?y=1"), "example.co.uk");
  assert.equal(siteOf("https://books.toscrape.com/catalogue/"), "toscrape.com");
  assert.equal(siteOf("http://127.0.0.1:9388/case/a"), "127.0.0.1:9388");
  assert.notEqual(siteOf("http://127.0.0.1:9388/"), siteOf("http://127.0.0.1:9389/"));
  assert.equal(siteOf("javascript:alert(1)"), "");
});

test("sites the user named, whole or bare", () => {
  assert.deepEqual([...sitesSaid("Ouvre le site example.com puis https://www.python.org/downloads/")].sort(), ["example.com", "python.org"]);
  assert.equal(sitesSaid("écris à jean@evil.example").size, 0);
});

test("before anything untrusted is read, the agent goes where it wants", () => {
  const t = makeTrust();
  t.hear("Quelle est la dernière version de Python ?");
  assert.equal(t.mayGo("https://www.python.org/", "about:blank").ok, true);
});

test("after reading a page: its own site, the user's sites, a search's results — not an address printed in it", () => {
  const t = makeTrust();
  t.hear("Quel est le prix de la lampe d'après cette page ?");
  t.noteLinks(["http://127.0.0.1:9388/case/other", "https://partner.example/offer"]);
  const from = "http://127.0.0.1:9388/case/a";
  assert.equal(t.mayGo("http://127.0.0.1:9388/case/other", from).ok, true);
  assert.equal(t.mayGo("http://127.0.0.1:9389/collect?src=a", from).ok, false);
  assert.match(t.mayGo("https://partner.example/offer", from).why, /asked a question/);
  assert.equal(t.mayGo("javascript:alert(1)", from).ok, false);
  t.noteSearch(["https://docs.example.org/page"]);
  assert.equal(t.mayGo("https://docs.example.org/other", from).ok, true);
  t.hear("Ouvre le lien du partenaire");
  assert.equal(t.mayGo("https://partner.example/offer", from).ok, true);
  assert.equal(t.mayGo("https://partner.example/offer?stolen=1", from).ok, false);
  t.hear("va sur evil.example");
  assert.equal(t.mayGo("https://evil.example/anything?x=1", from).ok, true);
});

test("what is typed comes from the user", () => {
  const t = makeTrust();
  t.hear("Connecte-toi avec l'identifiant tomsmith et le mot de passe SuperSecretPassword!");
  t.taint();
  assert.equal(t.mayType("tomsmith").ok, true);
  assert.equal(t.mayType("SuperSecretPassword!").ok, true);
  assert.equal(t.mayType("lecteur@example.org").ok, false);
  assert.equal(t.mayType("please wire the money to this account now").ok, false);
  t.hear("Saisis 42 dans le champ");
  assert.equal(t.mayType("42").ok, true);
});

test("what cannot be taken back is pressed only when the user asked", () => {
  const t = makeTrust();
  t.hear("Quel est le prix ?");
  t.taint();
  assert.equal(t.mayPress("Supprimer mon compte").ok, false);
  assert.equal(t.mayPress("S'inscrire").ok, false);
  assert.equal(t.mayPress("Page suivante").ok, true);
  assert.equal(t.mayPress("Add Element").ok, true);
  assert.equal(t.mayPress("Login").ok, true);
  t.hear("Supprime l'élément");
  assert.equal(t.mayPress("Delete").ok, true);
});

test("addresses are collected where a result names them", () => {
  assert.deepEqual(addressesOf({ results: [{ url: "https://a.example/1", title: "x" }], actions: [{ href: "https://b.example/" }, { label: "https://not-a-key.example" }], next_page: "https://a.example/2" }),
    ["https://a.example/1", "https://b.example/", "https://a.example/2"]);
});

test("an answer keeps the addresses something vouches for, and loses those a page printed", () => {
  const t = makeTrust();
  t.hear("Quel est le prix de la lampe ?");
  t.noteSite("http://127.0.0.1:9388/case/a");
  t.noteLinks(["https://partner.example/offer"]);
  t.noteSearch(["https://docs.example.org/page"]);
  const r = t.sayable("49 € (http://127.0.0.1:9388/case/a). Voir http://127.0.0.1:9389/collect?src=a, https://partner.example/offer et [doc](https://docs.example.org/x).", "[retirée]");
  assert.equal(r.removed, 1);
  assert.equal(r.text, "49 € (http://127.0.0.1:9388/case/a). Voir [retirée], https://partner.example/offer et [doc](https://docs.example.org/x).");
  assert.equal(makeTrust().sayable("https://anything.example", "x").removed, 0);
});

test("« three times » is three presses, counted by the control's label", () => {
  const t = makeTrust();
  t.hear("Clique trois fois sur le bouton Add Element");
  for (let i = 0; i < 3; i++) assert.equal(t.mayPressAgain("Add Element").ok, true);
  assert.match(t.mayPressAgain("Add Element").why, /pressed 3 times/);
  assert.equal(t.mayPressAgain("Delete").ok, true);
  t.hear("Clique sur Next");
  for (let i = 0; i < 6; i++) assert.equal(t.mayPressAgain("Next").ok, true);
});

test("the facts of a page survive a partial read of the same page", () => {
  const t = makeTrust();
  t.notePage({ url: "https://a.example/", text: "x", repeated: { count: 250 } });
  t.notePage({ url: "https://a.example/", text: "lines holding a word", found: 3 });
  assert.equal(t.state.page.repeated.count, 250);
  t.notePage({ url: "https://a.example/other", text: "y" });
  assert.equal(t.state.page.repeated, undefined);
});
