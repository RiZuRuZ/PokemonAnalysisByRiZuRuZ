# Champions Team Tuner

A personal tool for **Pokémon Champions, VGC 2026 Regulation M-D (doubles, bring 6 pick 4)**.
You give it your team, it plays thousands of bot-vs-bot battles against recent tournament teams,
and it keeps tweaking your team (Pokémon, items, abilities, moves, natures, stat points) to find
versions that win more often. You can lock the Pokémon you want to keep, watch replays of the
battles, and save the teams you like.

It runs on your own computer. Battles use the open-source
[Pokémon Showdown](https://github.com/smogon/pokemon-showdown) simulator and its Champions rules.

## Install

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
npm install
```

The install builds Pokémon Showdown from a pinned GitHub commit, so it takes a minute the first time.

## Run

```bash
npm start
```

Then open <http://localhost:5173> in your browser. Press Ctrl+C in the terminal to stop.

1. **Your team:** click *Import from Showdown* and paste your 6 Pokémon (Showdown export format).
   Click a Pokémon to edit its set and choose a lock:
   - *Free*: the tuner may swap this Pokémon out.
   - *Keep Pokémon*: it stays on the team, but its item, moves, nature and stat points can change.
   - *Keep exact set*: nothing about it changes.
2. **Opponents:** click *Refresh from pokemon-zone* to download top teams from recent Reg M-D
   tournaments on pokemon-zone.com. You can also paste a team you keep losing to and give it a
   higher weight. If the site can't be reached, the last downloaded teams are used.
3. Pick a time budget (10, 30 or 60 minutes) and click **Start tuning**. You can stop early;
   the best teams found so far are re-checked and shown.
4. **Results:** your original team's score comes first, then the 5 best teams found. Click a team
   to see it with the changes highlighted, copy it as a Showdown paste, use it as your new
   starting team, or save it. *Win rate by opponent* has links to watch one battle against each team.
5. **Saved teams** are kept in `data/history.json` on your computer.

## What the win rate means

**Win rates are estimates from bot-vs-bot simulations, not your real ladder win rate.**
Both sides are played by the same simple bot, so a team that needs clever play (or that beats
players who make mistakes) can score lower here than it does for you. The range in brackets is
a 95% confidence interval: when two teams' ranges overlap a lot, treat them as about equal.
Use the results as ideas to try, not as a final answer.

## Data

Everything is stored in `./data` (set `TUNER_DATA_DIR` to put it elsewhere):
downloaded meta teams, saved teams, past run summaries and cached Pokémon pictures
(from PokeAPI's sprite collection).

## Tests

```bash
npm test
```
