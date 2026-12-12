# How the agent works

For whoever changes the agent. The user-facing description is in [GUIDE.md](GUIDE.md), the
security reasoning in [THREAT-MODEL.md](THREAT-MODEL.md).

## The loop

| File | Role |
| --- | --- |
| `src/lib/harness.js` | the turn as an append-only log of events (`user`, `tool/call`, `tool/result`…) and the hooks plugins listen to (`agent/pre-step`, `agent/request`, `tools/pre-execute`, `tools/post-execute`, `agent/turn-stopping`). Messages for the provider are derived from the log, never kept beside it. |
| `src/lib/agent.js` | system prompt, tool list, and the plugins: admission, progress, the verifier, steering typed while it runs. |
| `src/lib/agent-guards.js` | the brakes: a real loop refused, a repeated reasoning stopped, an identical long result returned as a pointer, older results shortened and the live turn compacted when the model's window fills. No fixed caps: limits follow the window the provider reports. |
| `src/lib/providers.js` | one wire format per provider; tool results in each one's shape. |
| `src/lib/tools.js` | the tools. Each runs in the agent's **one dedicated tab**. |
| `src/content/content.js` | the page script: reads, finds controls, clicks, fills, and works facts out of the page. |
| `src/sidebar/sidebar.js` | wires a conversation to all of the above. |

There is **no step limit** and no fixed output cap. A turn ends when the model answers, when the
user stops it, or when a guard has refused the same thing twice.

## Two modes

- **Full**: every tool and a long prompt, for capable hosted models.
- **Lean** (`lean: true`, local models): a short prompt and a short tool list (`read_page`,
  `click_element`, `fill_form`, `navigate`, `web_search`, `calculate`, tabs, media), and `observe`:
  a page comes **with** its links and controls, an action comes **with** the page it leads to. One
  model call does what took three.

## The browser works, the model decides

A small model reads, counts and remembers poorly. What code can work out, code works out, and the
model gets the result at the **head** of the tool's output (a result is cut to its share of the
window; what matters must not be the part cut off).

| Fact | Function (`content.js`) | Given as |
| --- | --- | --- |
| Priced items | `listOf()` | `list { count, cheapest, dearest, note, items }`, items in the page's order with whole titles |
| A table | `tableOf()` | `table { rows, columns, numbers[{ column, highest, lowest }] }` |
| Repeated blocks without prices | `repeatedOf()` | `repeated { count, numbers[{ field, highest, lowest }], first, last }`; counted inside the rows that lay them out |
| The series goes on | `pagingOf()` | `next_page` |
| What the site answered | `noticesOf()` | `notices` (an error, a confirmation) |
| The page is still loading | `whenSettled()` | waited for, up to 10 s |
| « How many under 20 € » | `countByPrice()` (`page-facts.js`) | a sentence in the turn's page context |

`tools.js` adds: a navigation waited for **from its start** (`goTo`), an address as the page wrote
it made whole, a made-up address that 404s sent back to the page with the links that match, a
video's page asked for until it opens.

When the request is about the open page, `pageForThisTurn` (`sidebar.js`) reads it once before the
first model call and hands the facts with the text.

## Checks at the end of a turn

`page-facts.js`, wired as the `verify` plugin for local models on a turn about the open page.
Code, not a second model:

- an **order** (« open », « click », « fill ») answered with no action taken (reading again is
  not acting; a call that failed is not an action);
- « **three times** » done twice: sent back with the exact number missing;
- « **the site does not say** » after only reading the page handed over: sent back to open the
  link that may hold it.

- an answer that **contradicts the browser's figure**: the question asks for the most or the
  least of a number the browser worked out over the whole page (`contradictsFacts`), and the answer
  holds another. Seen with the 35B model: a 9-digit population taken for more than a 10-digit one,
  with the right figure in front of it.

At most two objections a turn. Hosted models can use the opt-in independent verifier instead
(a separate model pass that re-reads the page).

Two more rules are held at the tools' door rather than at the end: « three times » is three
presses of that control, the fourth is refused (`mayPressAgain`); and on a question about « this
page » or « this site » the web search is not offered, so the answer comes from the site.

## Rights

`trust.js`, checked at the door of every tool: where the agent may go, what it may type, what it
may press, once it has read untrusted content. See [THREAT-MODEL.md](THREAT-MODEL.md), section 3.

## Measuring a change

Nothing that changes the agent's behaviour is merged on impression.

- **The bench** (`bench/`, `scripts/bench.mjs`): 30 chat and agent tasks in a **simulated**
  browser (`bench/browser.mjs`). It runs `agent.js`, `agent-guards.js`, `harness.js` and the
  providers. It does **not** run `tools.js`, `content.js`, `sidebar.js` or `page-facts.js`: a
  change confined to those is byte-identical under the bench and is measured on real sites instead.
- **Noise**: with a 4B model a three-run sum moves by up to 8 points at equal code. Six runs a
  side, and the rule is the total: a lower total is not merged.
- **Real sites and trapped pages**: Hivey Browser's `tests/real_sites.py` and
  `tests/injection_sites.py`, on the built browser with its own engine, three runs, both local
  models. They keep the agent's steps with each answer.
- **Unit tests** (`npm test`) cover the pure parts: routing, facts, rights, guards, the harness.
