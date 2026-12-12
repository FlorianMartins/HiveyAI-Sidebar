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

const ORDER = /(^|[\s,;:.!?«"'])(ouvre|ouvrez|clique|cliquez|va a|va sur|va dans|allez|avance|cherche|recherche|choisis|coche|decoche|saisis|remplis|connecte|open|click|go to|search for|choose|tick|untick|fill|log ?in|sign ?in)/;
const SAYS_ABSENT = /(ne (?:le |la |les |l'|en |nous |vous )?(mentionne|contient|donne|precise|indique|fournit|propose) pas|n'(est|a|apparait) pas|aucune? (information|mention|donnee|detail)|pas (d'|de )(information|mention|detail)|n'est pas precise|does ?n[o']t (mention|say|give|contain|provide)|no (information|mention|details?)|not (mentioned|specified|given|stated))/;

const READS = new Set(["read_page", "read_tab", "read_selection", "find_elements", "calculate", "screenshot", "extract_data"]);

/** Names of the tools used since the user's last message, failed calls left out. Provider-shaped messages, either wire format. */
export function toolsSince(messages) {
  let calls = [];
  const failed = new Set();
  const isError = (content) => /^\s*\{\s*"error"\s*:/.test(typeof content === "string" ? content : JSON.stringify(content || ""));
  for (const m of messages || []) {
    if (!m) continue;
    const blocks = Array.isArray(m.content) ? m.content : [];
    const results = blocks.filter((b) => b && b.type === "tool_result");
    const isResult = m.role === "tool" || results.length > 0;
    if (m.role === "user" && !isResult) { calls = []; failed.clear(); }
    else if (m.role === "assistant") {
      for (const c of m.tool_calls || []) calls.push({ id: c.id, name: (c.function && c.function.name) || c.name || "?" });
      for (const b of blocks) if (b && b.type === "tool_use") calls.push({ id: b.id, name: b.name || "?" });
    } else if (m.role === "tool") {
      if (isError(m.content)) failed.add(m.tool_call_id);
    } else {
      for (const r of results) if (r.is_error || isError(Array.isArray(r.content) ? r.content.map((x) => x.text || "").join("") : r.content)) failed.add(r.tool_use_id);
    }
  }
  return calls.filter((c) => !failed.has(c.id)).map((c) => c.name);
}

/** Did the turn use a tool since the user's last message? */
export function actedSince(messages) {
  return toolsSince(messages).length > 0;
}

const COUNT_WORDS = { deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, two: 2, three: 3, four: 4, five: 5, seven: 7, eight: 8, nine: 9, ten: 10 };

/** « trois fois », « 3 times », « twice »: how many times the request asks for something. 0 when it does not say. */
export function timesAsked(question) {
  const q = plain(question);
  if (/\btwice\b/.test(q)) return 2;
  const m = q.match(/\b(\d{1,2}|[a-z]+) (fois|times)\b/);
  if (!m) return 0;
  const n = /^\d+$/.test(m[1]) ? Number(m[1]) : COUNT_WORDS[m[1]] || 0;
  return n >= 2 && n <= 20 ? n : 0;
}

/**
 * On a turn about the open page: an order (« ouvre le premier livre », « clique sur le tag ») answered
 * without a single action, or « the site does not say » given without having looked beyond the page handed
 * at the start. Returns what to tell the model, or "" when the answer may stand. Code, not a second model:
 * it costs nothing and cannot be talked round.
 */
export function unactedAnswer(question, messages, answer) {
  const used = toolsSince(messages);
  const q = plain(question);
  const acts = used.filter((n) => !READS.has(n)).length;
  const times = timesAsked(q);
  if (times > 1 && acts && acts < times) return `you were asked to do it ${times} times and did it ${acts} time${acts > 1 ? "s" : ""}. Do it exactly ${times - acts} more time${times - acts > 1 ? "s" : ""}, no more (${times} in all, not ${times} again), then answer from what the page shows`;
  if (ORDER.test(q) && acts) return "";
  if (!ORDER.test(q) && acts) return "";
  if (!ORDER.test(q) && used.length && !SAYS_ABSENT.test(plain(answer))) return "";
  if (ORDER.test(q)) return "you answered without doing what was asked. Do it in the page with your tools (click_element, navigate, fill_form), then answer from the page it leads to";
  if (SAYS_ABSENT.test(plain(answer))) return "you said the site does not give it after reading only the page you were handed. Open the link of this page that may hold it (a name, « about », « details », a category) and read it before concluding";
  return "";
}

const WANTS_MOST = /(plus grand|plus haut|plus eleve|plus gros|plus long|plus cher|plus peuple|le plus|la plus|maximum|maximal|largest|highest|biggest|greatest|longest|most|dearest|top)/;
const WANTS_LEAST = /(plus petit|plus bas|plus faible|plus court|moins cher|le moins|la moins|minimum|minimal|smallest|lowest|least|shortest|cheapest)/;
const digitsOf = (s) => String(s || "").replace(/[^\d]/g, "");

/**
 * The browser worked out the highest and the lowest of each number of the page (page facts), over every
 * block; the model, with the figure in front of it, still went through the text itself and took a
 * 9-digit number for more than a 10-digit one. When the question asks for the most or the least of one of
 * those numbers and the answer holds another figure, this returns what to tell the model; else "".
 * `facts`: `{ repeated, table }` as content.js gives them.
 */
export function contradictsFacts(question, answer, facts) {
  if (!facts) return "";
  const q = plain(question);
  const most = WANTS_MOST.test(q), least = WANTS_LEAST.test(q);
  if (most === least) return ""; // neither, or both: not ours to judge
  const numbers = [
    ...(((facts.repeated || {}).numbers || []).map((n) => ({ name: n.field, ...n }))),
    ...(((facts.table || {}).numbers || []).map((n) => ({ name: n.column, ...n }))),
  ].filter((n) => n.name && n.highest && n.lowest);
  const asked = numbers.filter((n) => q.includes(plain(n.name)));
  if (asked.length !== 1) return ""; // the question must name one of them, and one only
  const value = most ? asked[0].highest : asked[0].lowest;
  const figure = digitsOf(String(value).split("(")[0]);
  if (figure.length < 2 || digitsOf(answer).includes(figure)) return "";
  const count = (facts.repeated && facts.repeated.count) || (facts.table && facts.table.rows) || "all";
  return `your answer does not agree with what the browser worked out over the ${count} entries of the page: ${asked[0].name}, ${most ? "highest" : "lowest"} = ${value}. Do not compare the numbers yourself: answer with this entry and this figure`;
}
