// What the browser works out from a page before the model reads it. Pure: tested without a page.

/** « £13.99 », « 1 299,00 € », « $1,311.99 » → a number, or null. */
export function amountOf(price) {
  const m = String(price || "").replace(/[\s\u00a0\u202f]/g, "").match(/\d[\d.,]*/);
  if (!m) return null;
  let n = m[0].replace(/[.,]$/, "");
  const last = Math.max(n.lastIndexOf(","), n.lastIndexOf("."));
  if (last >= 0 && n.length - last - 1 <= 2) n = n.slice(0, last).replace(/[.,]/g, "") + "." + n.slice(last + 1);
  else n = n.replace(/[.,]/g, "");
  const value = Number(n);
  return Number.isFinite(value) ? value : null;
}

const UNDER = /(?:moins de|en dessous de|au-dessous de|sous(?: les)?|inferieure?s? a|under|below|less than|cheaper than|unter|menos de)\s*(?:[£$€]\s*)?(\d+(?:[.,]\d+)?)/;
const OVER = /(?:plus de|au-dessus de|superieure?s? a|over|above|more than|uber|mas de)\s*(?:[£$€]\s*)?(\d+(?:[.,]\d+)?)/;
const plain = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/**
 * « Combien coûtent moins de 20 £ ? » on a page whose list the browser read: the count, and the items.
 * A small model listed three right ones, a fourth above the limit, and answered « 8 ».
 */
export function countByPrice(question, list) {
  if (!list || !Array.isArray(list.items)) return "";
  const q = plain(question);
  const under = q.match(UNDER), over = q.match(OVER);
  if (!under && !over) return "";
  const hi = under ? Number(under[1].replace(",", ".")) : Infinity;
  const lo = over ? Number(over[1].replace(",", ".")) : -Infinity;
  const priced = list.items.map((it) => ({ ...it, amount: amountOf(it.price) })).filter((it) => it.amount !== null);
  if (priced.length < 2) return "";
  const kept = priced.filter((it) => it.amount < hi && it.amount > lo);
  const range = under && over ? `more than ${over[1]} and less than ${under[1]}` : under ? `less than ${under[1]}` : `more than ${over[1]}`;
  return `[Counted by the browser: ${kept.length} of the ${priced.length} priced items of this page cost ${range}${kept.length ? `: ${kept.slice(0, 40).map((it) => `${it.title} (${it.price})`).join("; ")}` : ""}.]`;
}
