# Token Split

Splits one shared Claude plan fairly between 2 to 5 people. Each person's computer counts its own Claude Code usage automatically, weights it by model price, and a shared page shows who has used more than their share.

Everything is one file: `token-split.html`, a claude.ai Artifact page.

## How it works

- The page is installed as an app from the Claude desktop app ("Install as app"). Each person installs it once on their own computer, clicks **Allow access**, and picks their name.
- While the app is open it checks every minute. It reads the transcripts Claude Code already writes to `~/.claude/projects/**/*.jsonl`, takes `message.usage` from each assistant reply, drops duplicates (same `message.id` + `requestId`), and prices each reply at Anthropic's API list prices.
- Daily totals go to the artifact's shared database, one document per computer (`devices/<deviceId>`). Only totals leave the computer; transcripts are never uploaded or changed.
- On Windows, each check is one read-only PowerShell pass (`-EncodedCommand`) that seeks to saved byte offsets and reads only new bytes. On other systems it uses the desktop app's file reads.
- Local state lives in `~/.token-split/state.json`: device id, chosen person, file offsets, dedupe hashes, daily totals.
- If the app was closed, it catches up when it opens again, up to 35 days back. Claude Code keeps about 30 days of logs by default.

Not counted: chats on claude.ai, in the desktop app's chat, and on phones. Anthropic shows one usage meter for the whole account, with nothing that splits it by person.

## Publishing it (steps for Claude)

The account that publishes the artifact must be the same account the Claude desktop app is signed into on each computer. Claude only grants file access (`full-access`) to an installed artifact from the viewer's own account or organization, so a copy shared from another account installs but can't count.

1. Publish `token-split.html` with the Artifact tool:
   - `capabilities`: `{"db": {}, "desktop": {}}`
   - `icon`: `"scale"`
   - `description`: "Splits one Claude Pro plan fairly: each computer counts its own Claude Code tokens automatically, weighted by model."
   - The page's own manifest tag already asks for `full-access` and `menu-bar`.
2. Seed the settings with the ArtifactData tool: `set`, collection `state`, doc `settings`:
   ```json
   {
     "people": [
       { "id": "p1", "name": "Rutuparn", "share": 50 },
       { "id": "p2", "name": "Friend", "share": 50 }
     ],
     "split": "even",
     "weekStart": 1,
     "since": 1795890600000
   }
   ```
   - `since` is the ms timestamp of local midnight on the first day to count. `1795890600000` is 29 Nov 2026 in India time. Get another with `node -e "console.log(new Date(2026,10,29).getTime())"`.
   - Person ids are `p1` to `p5`. `weekStart` is 0 = Sunday to 6 = Saturday; match the day the plan's weekly limit resets.
   - Names, shares, the start date and the week start can all be changed later in the page's Settings.
3. Each person opens the artifact link in the Claude desktop app, signed into that same account. Then: Install as app, open Token Split, Allow access, and pick their name.

After the first publish, check the database once: `list` collection `state` should show the settings, and `devices` stays empty until a computer has counted something.

## Data model

- `state/settings`: `{ people: [{ id, name, share }], split: "even" | "custom", weekStart, since }`
- `devices/<deviceId>`: `{ v, person, label, platform, since, lastActivity, updatedAt, days: { "YYYY-MM-DD": { c, i, o, w, r, n, m } } }`
  - `c` weighted cost in USD at API prices, `i` input tokens, `o` output, `w` cache writes, `r` cache reads, `n` messages, `m` cost by model family (`fable`, `opus`, `sonnet`, `haiku`, `other`).

## Prices

`PRICES` in the script, USD per million tokens, Anthropic list prices as of Nov 2026: Fable 5.2 $8 / $40, Opus 5.5 $4 / $20, Sonnet 5.5 $2 / $10, Haiku 5.5 $0.10 / $0.50, plus older models. Cache reads use each model's cache-read price. Cache writes cost 1.25x input (5 min) or 2x input (1 h). Fast mode counts double.

## Testing

```
node tools/test-readers.js token-split.html
```

This is read-only. It syntax-checks the page script, runs the PowerShell reader exactly as the app does on the last 24 hours of this computer's logs, compares the result with the plain JavaScript reader, and runs an incremental pass. On 29 Nov 2026 the two readers matched (769 vs 770 messages, the extra one written mid-test), and the incremental pass took about 0.5 s.
