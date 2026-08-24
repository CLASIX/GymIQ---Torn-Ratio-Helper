# GymIQ

GymIQ is a Torn userscript that analyzes your battle stats, checks Baldr/Hank/custom ratio health, and provides an always-available next-stat recommendation whenever all four stats can be read.

## Features

- Live ratio panel on Torn's gym page
- Baldr, Hank, and custom ratio support
- Specialist-gym stat-rule and safety-margin checks
- Always-on Train Next guidance, including balanced/A+ maintenance cycles
- Symmetric ratio health grading that recognizes both deficits and overages
- Persistent weekly gym-energy counter with a Sunday 18:00 Torn City Time reset
- Automatic panel refresh after an observed gym train
- What-If calculator
- Complete-stat history snapshots in fixed one-hour periods
- Export tab
- Dark/light responsive interface designed for readable browser and webview use

## Files

- `GymIQ.js`: canonical source file
- `GymIQ.user.js`: synchronized installable userscript for browsers and GitHub raw hosting
- `tests/`: dependency-free ratio-engine regression tests
- `scripts/`: source synchronization and artifact verification
- `RELEASE_NOTES.md`: changelog
- `TORNPDA_INSTALL.md`: TornPDA-specific install notes

## Browser Install

Install the script in your userscript manager and open:

`https://www.torn.com/gym.php`

Then refresh the gym page once.

## Train Next Guidance

When all four battle stats are available, Train Next always recommends one actionable stat. GymIQ prioritizes restoring specialist-gym stat rules, then target deficits and overages. Once a build is balanced, Baldr and Custom begin the next cycle with the configured high stat; Hank builds a medium-stat buffer before increasing the high stat. War Mode changes recommendation weighting only and does not alter targets, grades, or gym checks.

GymIQ deliberately withholds Train Next when stat data is incomplete rather than guessing from missing values.

## Weekly Energy Tracking

GymIQ records decreases in the energy value displayed on Torn's gym page and persists the observed total for the current tracking week. The counter resets every Sunday at 18:00 Torn City Time (TCT/UTC) and can also be reset manually from Settings.

The counter is observational: GymIQ must be active on the gym page when training occurs. It cannot reconstruct energy spent before installation, while the script was inactive, or away from the gym page. Identical near-simultaneous transitions are deduplicated to reduce double-counting from multiple open tabs.

## Specialist-Gym Results

Specialist-gym results evaluate Torn's published battle-stat ratio requirements and warn when a build is at the boundary. They are not confirmation of actual access: GymIQ cannot detect whether the prerequisite gym has been unlocked or whether specialist membership has been purchased.

## GitHub Raw Install

Install the raw `GymIQ.user.js` URL in your userscript manager:

`https://raw.githubusercontent.com/CLASIX/GymIQ---Torn-Ratio-Helper/main/GymIQ.user.js`

## TornPDA

TornPDA support appears to depend heavily on TornPDA's own userscript parser and app version.

- If scripts work in TornPDA, set injection time to `END`
- If TornPDA says `no header found`, the issue is likely TornPDA-side rather than GymIQ itself
- See `TORNPDA_INSTALL.md` for the short user note

## Development

GymIQ has no runtime or development package dependencies. Node.js 20 or newer is used only for local checks.

```bash
npm test        # Run ratio-engine tests
npm run sync    # Copy canonical GymIQ.js to GymIQ.user.js
npm run check   # Syntax, tests, and synchronization verification
```

Always edit `GymIQ.js`, run `npm run sync`, and then run `npm run check` before publishing.

## License

MIT
