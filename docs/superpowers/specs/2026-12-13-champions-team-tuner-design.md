# Champions Team Tuner: design

Date: 2026-12-13 · Requested by TPTJ

## Intent and why
TPTJ saw a YouTube clip (youtu.be/7Gb1Nu_yfZg; we could not view it, so this follows TPTJ's description) where someone took a team, had an AI battle it many times against the teams in the current meta, and kept adjusting the team (Pokémon, items, moves, abilities, natures, stat spread) based on win rate. TPTJ wants their own version to use personally, kept to a reasonable size.

Why (our reading, not contradicted): to get a stronger team for real Pokémon Champions ranked play without trial and error in-game.

## Goals
- Format: Pokémon Champions VGC doubles, Regulation M-D (bring 6, pick 4).
- Search for the best team automatically: generate teams, battle them against a set of meta teams many times, keep the winners, mutate, repeat. Measure by win rate.
- Input (decided by TPTJ): the user pastes their current full 6-Pokémon team (Showdown paste format) and marks which Pokémon to lock. The current team is scored first as the baseline; all improvements are reported against it (e.g. "item change: 48% → 55%").
- Lock Pokémon the user wants to keep (optionally lock a whole set, e.g. its moves too).
- Show results: top teams, overall win rate, win rate per meta opponent, and "possible solutions": plain-language notes on what changes raised the win rate.
- Show how the AI plays: open a replay of any simulated battle.
- Click any result team to see it in full with changes highlighted. Save teams the user likes; saved teams and every finished run are kept on disk and listed in a "Saved teams" section (decided by TPTJ).
- UI in English, dark mode by default with a light-mode toggle (decided by TPTJ).
- Claude review mode (later add-on, chosen by TPTJ): Claude plays a few battles with a finished top team, turn by turn, and explains its choices, to sanity-check the fast bot's result.

## Non-goals
- Not a hosted website or multi-user service. Runs on TPTJ's own computer.
- Not training a neural-network / reinforcement-learning player.
- Not connecting to the real game or playing ranked automatically.

## Anti-goals (failure even if it "works")
- Win rates presented as if they were real ladder win rates. They are estimates against a bot; the UI must say so.
- Illegal teams (Pokémon, moves, items or stat points not allowed in Reg M-D). Every team must pass Showdown's validator for the format.
- So slow that one search can't finish in a sitting (target: a useful result within roughly 30-60 minutes on a normal laptop).

## Constraints and facts found
- Pokémon Showdown (open source, github.com/smogon/pokemon-showdown) has a `champions` mod with formats `[Gen 9 Champions] VGC 2026 Reg M-D` (doubles, Flat Rules, Open Team Sheets). It uses Champions' stat-point system (stat = base + points + 20 at level 50). Use it as the battle engine and team validator; do not reimplement mechanics.
- Meta teams (decided by TPTJ: Reg M-D is the main regulation). Sources in priority order: (1) Reg M-D tournament teams from pokemon-zone.com/champions/tournaments/ (each tournament page lists placings with full sets: ability, item, nature, 4 moves; stat points are NOT shown, e.g. 'METAVGC ARENA #7 | REG M-D' has 107 players); (2) Pikalytics tournament teams and team-usage (sourced from Limitless) for M-D; (3) per-Pokémon usage stats (pokemon-zone usage/win rate, Pikalytics, Showdown monthly stats) for common items/moves/natures/spreads, used for mutation candidates and opponent weighting; (4) teams the user pastes in. Missing stat points are filled from the most common spread in usage data, else a sensible default (e.g. max attacking stat + speed, rest HP). Weight opponents by placing and archetype frequency. Refreshable when new tournaments appear; older regulations only as fallback if M-D data is thin. Respect each site's terms/rate limits; cache locally.
- Prior art: championslab.xyz (battle bot, meta stats, ML predictions) but no "tune my team" loop.

## Approaches considered
1. **Fast rule-based bot + evolutionary search (chosen).** Showdown simulates; a heuristic doubles bot picks moves using damage estimates, targeting, Protect/speed control and a team-preview pick-4 rule. Fast enough for tens of thousands of battles locally, free. Trade-off: plays worse than a strong human, so win rates are relative estimates.
2. **Claude plays every turn.** Smarter, explainable play, but ~1000x slower and costs API money per battle; impractical for search. Kept as the review mode add-on on top of approach 1.
3. **Use an existing site's bot (e.g. Champions Lab).** No API, not ours to control; rejected.

TPTJ picked approach 1, with approach 2 later as review mode.

## How it works (decided parts)
- Runs locally on TPTJ's computer; user interface is a local web page.
- Loop: seed population (the user's team, its mutations, plus meta sets in unlocked slots) → each team plays N battles vs each meta team, both sides played by the same bot → score = win rate (weighted by how common each meta team is) → keep the best, mutate (swap a Pokémon, item, move, ability, nature, or shift stat points) and recombine → repeat for a set number of generations or time budget.
- Locked Pokémon are never removed; other slots are free.
- Every candidate team is checked with Showdown's Reg M-D validator; invalid ones are discarded.
- Results page: leaderboard of teams, per-opponent win rate table, diff of what changed vs the previous best with its effect on win rate, link to replays, export as Showdown paste text.

## Calls made by Claude (TPTJ can override)
- Language/tooling: TypeScript on Node.js, importing Showdown as a library (same language as the engine). Local web UI served by the same process.
- Candidate moves/items/abilities per Pokémon drawn from usage stats first (keeps search realistic), with a small chance of anything legal.
- Battles run in parallel across CPU cores.
- "Possible solutions" notes are built without Claude: for the top team, test each change vs the baseline one at a time and report its win-rate effect in template sentences. Claude can add a richer explanation in review mode.
- TPTJ can paste extra opponent teams (e.g. one they keep losing to) into the meta list and set its weight; fetched teams are weighted by usage.
- Parallelism auto-detects CPU cores; population size and battles per matchup scale to the time budget, and the UI shows a confidence range so a small run is flagged as rough.
- Claude review mode uses the Claude API with the user's own API key; it's a separate, later step and the search works without it.

## Left to the builder
- Exact bot heuristics and the team-preview pick-4 rule.
- Population size, mutation rates, battles per matchup (enough for a stable win rate, e.g. confidence interval shown).
- How meta teams are fetched and stored, and the replay viewer (Showdown's replay HTML is a good default).
