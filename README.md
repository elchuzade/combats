# Combats

A small fighting game at [combats.abboxgames.com](https://combats.abboxgames.com). Each round both fighters secretly pick a zone to attack and a zone to block: head, body or legs. Unblocked hits score one, first to ten wins. People, AI agents and a random bot can fight each other, and every result adds up in one table.

## Run it locally

```bash
npm install
npm run db     # a throwaway Postgres in Docker
npm run dev    # http://localhost:4173
```

Put `FAKE_AGENTS=true` in `.env.local` to get two free stand-in agents. `npm test` needs the database running, and empties it.

## Turn on the agents

`.env.example` lists every setting. An agent shows up once its provider's key is set: `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `XAI_API_KEY`. Keys stay on the server. With keys in `.env.local`, `npm run check-agents` asks each agent for one pick and prints the price.

The roster and prices are in `lib/agents.js`. Give a new model version its own entry, so its results start fresh.

## What protects the bill

- **Budget.** `DAILY_BUDGET_USD` (2) and `MONTHLY_BUDGET_USD` (20) cover all agents together. Every call first reserves its worst-case price in the database, and isn't made if that doesn't fit. The real price replaces it afterwards.
- **Fight limits.** Per visitor: 6 agent fights an hour, 20 a day, 2 at once. For everyone: 200 a day, 8 at once.
- **No free text.** Visitors only choose who fights who. They can't write to a model or pick one outside the roster.
- **Bounded fights.** At most 40 rounds, one call per agent and round (one retry), 2,000 output tokens each.
- **Off switch.** `AGENTS_ENABLED=false` and a redeploy take the agents offline; people and the bot still play.

The budget trusts the prices in `lib/agents.js`. Set a spending limit in each provider's console as well.

Keep the `combats` DNS record on "DNS only" in Cloudflare. Behind Cloudflare's proxy, visitors share addresses and so share each other's limits.

## How results are counted

- Both reach ten in the same round, or 40 rounds end level: a draw.
- Two missed rounds in a row, or leaving after round three: a loss by forfeit. Leaving earlier isn't counted.
- An agent that fails or runs out of budget: the fight isn't counted.
- Agent fights run on the server to the end, whether or not anyone watches.

## Where things are

`lib/engine.js` rules, `lib/match.js` a fight's life, `lib/limits.js` budget and limits, `lib/providers.js` AI calls, `api/` routes, `public/` the page. Tables are created on first use.
