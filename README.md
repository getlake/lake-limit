# lake-limit

Estimate when you will hit your Claude weekly limit, from the Claude Code logs already on your machine.

You tell it the percentage that **Settings > Usage** shows. It adds up the tokens in your local logs for the current week, infers what 100% is worth, and projects when you would reach it at your current pace, and whether that is before your weekly reset.

This is the terminal version of the [web predictor](https://getlake.dev/weekly-limit/?utm_source=npm&utm_medium=cli&utm_campaign=wl1). It uses the same parsing and math.

```
npx lake-limit --pct 42 --reset "Mon 09:00" --pace 72h
```

## What it prints

- inferred weekly cap (tokens used / the percent you entered)
- tokens used this week, and the projected time you hit 100%, compared with your reset
- the three pace scenarios (average since reset, last 72 hours, last 24 hours)
- top 5 by model, by project and by subagent
- your 5 biggest sessions

## Options

| Option | Meaning |
| --- | --- |
| `--pct <n>` | Percent used, from Settings > Usage. Asked for interactively if you leave it out in a terminal; otherwise usage is printed. |
| `--reset "Mon 09:00"` | Your weekly reset, local time. Without it, the last 7 days are used and the reset is unknown. |
| `--pace since\|72h\|24h` | Which pace drives the headline projection. Default `since`. |
| `--count nocache\|all\|out` | `nocache` (default): input + output + cache-write tokens. `all` adds cache reads. `out`: output only. |
| `--dir <path>` | Logs folder. Default `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`). Subagent logs under it are included. |

Messages are de-duplicated by message id, since Claude Code can write the same message more than once. A missing or empty folder prints a plain message instead of failing.

## Example output

Generated from a **synthetic fixture** (fake projects and made-up token counts, no real data; see `test/make-fixture.js`):

```
lake-limit: Claude weekly limit estimate
========================================
Window   Mon 7 Dec 09:00 (last reset) to now [UTC]
Counting input + output + cache-write tokens (cache reads excluded)
Reading  9 file(s), 110 messages in window (30 repeated lines merged, 6 unreadable skipped)

Used          7.5M tokens (60% of your weekly limit, as you entered it)
Inferred cap  ≈12.5M tokens per week  (= used / 60%)

Projected 100%  Sun 13 Dec 09:43, about 2.9 days from now, 23 h BEFORE your reset on Mon 14 Dec 09:00.
Pace used       Last 24 hours (constant rate)

Pace scenarios
  Pace                  Tokens/hour  Projected 100%                Week ends at
  Average since reset   100k         Sat 12 Dec 14:00              ≈134%
  Last 72 hours         102k         Sat 12 Dec 12:52              ≈136%
  Last 24 hours         72k          Sun 13 Dec 09:43              ≈113%

Top 5 by model
  claude-opus-4-5       4.1M    55%  ≈33% of cap
  claude-sonnet-4-5     3.3M    44%  ≈27% of cap
  claude-haiku-4-5       55k   0.7%  ≈0.4% of cap

Top 5 by project
  acme/shop-api      5.3M    71%  ≈43% of cap
  acme/web-app       1.9M    25%  ≈15% of cap
  demo/notes-cli     297k   4.0%  ≈2.4% of cap

Top 5 by subagent
  Main thread (no subagent)     7.0M    93%  ≈56% of cap
  code-reviewer                 267k   3.6%  ≈2.1% of cap
  Explore                       267k   3.6%  ≈2.1% of cap

Biggest sessions
  sess01-0 acme/shop-api                   2.8M    37%  ≈22% of cap
  sess00-0 acme/shop-api                   2.6M    34%  ≈21% of cap  (10% subagents)
  sess10-0 acme/web-app                    986k    13%  ≈7.9% of cap  (27% subagents)
  sess11-0 acme/web-app                    874k    12%  ≈7.0% of cap
  sess21-0 demo/notes-cli                  149k   2.0%  ≈1.2% of cap

Estimate only. One machine only. Anthropic does not publish the weekly limit; Settings > Usage is the real meter.
Web version + alerts waitlist: https://getlake.dev/weekly-limit/?utm_source=npm&utm_medium=cli&utm_campaign=wl1
```

Regenerate it with `npm run example`.

## Privacy

- Reads only the log files under the folder you point it at, on your machine.
- Makes **no network calls** and sends **no telemetry**. No runtime dependencies. The only URL is the text line it prints at the end.
- Prints your project folder names and session ids to your own terminal, so check before pasting output into a public place.

## Honest limits

- It is an **estimate**. Anthropic does not publish the weekly limit or how it weighs tokens, so the inferred cap is only "the tokens in these logs divided by the percent you typed". Rounding in the percentage matters most when it is small.
- **One machine only.** Usage on other computers, claude.ai, or the desktop app is not in these logs, so the cap will come out too low.
- The projection is a straight line at the chosen pace. Real usage is bursty.
- **Settings > Usage is the real meter.**

## Requirements and license

Node.js 18 or newer. MIT license, by Lake (getlake).

Web version, with an alerts waitlist: https://getlake.dev/weekly-limit/?utm_source=npm&utm_medium=cli&utm_campaign=wl1
