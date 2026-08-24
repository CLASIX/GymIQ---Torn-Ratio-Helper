# GymIQ Release Notes

## Version 5.2.0

This release keeps **Train Next** available after a complete stat read, including when Ratio Health reaches A+.

### Changed

- Removed the balanced-build dead end where Train Next disappeared once every trainable stat was within tolerance.
- Added next-cycle guidance for balanced Baldr, Hank, and Custom builds.
- Added fine-tuning guidance for small target deficits and mild overages that remain inside the normal A+ tolerance band.
- Rewrote recommendation text so maintenance guidance never displays meaningless output such as `Need +0` or an unavailable amount.
- Updated Info, Settings, metadata, README, forum copy, and automated rendering checks to describe the new behavior.

### Recommendation priority

For every complete four-stat read, GymIQ now evaluates recommendations in this order:

1. Restore a failed two-stat specialist-gym rule.
2. Restore a failed single-stat specialist-gym rule.
3. Address a material preferred-target deficit.
4. Prepare Hank's medium stats before a required high-stat rebalance.
5. Raise the selected high stat when another stat is materially over target.
6. Fine-tune a small remaining target deficit or mild overage.
7. If already balanced, start the next maintenance cycle.

### Balanced/A+ behavior

- **Baldr:** recommends the selected high stat. Raising it begins the next ratio cycle and increases room for the lower target stats.
- **Custom:** recommends the selected high stat once all configured targets are balanced.
- **Hank:** recommends the lower-progress medium stat before raising the high stat. This builds buffer on the side used by Hank's opposite combination gym instead of weakening that rule immediately.
- **War Mode:** still affects only recommendation weighting toward Defense and Dexterity; targets, grades, and gym-rule checks are unchanged.
- **Incomplete data:** remains the sole case where Train Next is withheld, because GymIQ will not guess from missing stats.

At an exact Hank dual-gym boundary, increasing any one stat can temporarily move one requirement away from the boundary. GymIQ chooses a medium stat first as the safer preparation for the next cycle, then returns to access restoration/high-stat rebalancing as the live values change.

### Unchanged

- Ratio targets and symmetric health scoring.
- Specialist-gym stat-rule calculations and membership/unlock disclaimer.
- Weekly energy counting, persistence, Sunday 18:00 TCT reset, and manual reset.
- History, What-If, Export, themes, and compact Overview layout.

### Verification

- Added balanced recommendation tests for all four high-stat choices under both Baldr and Hank.
- Added custom-ratio fine-deficit and mild-overage tests.
- Updated Overview, Info, and Settings rendering assertions.
- Full dependency-free test count is now 36.

## Version 5.1.2

- Moved the compact energy-tracking scope note directly beneath the Weekly Gym Energy metric.
- Shortened the note so it no longer appears associated with Ratio Health or adds unnecessary height.

## Version 5.1.1

This patch reduces the Overview footprint after live testing of the weekly tracker.

- Integrated Weekly Gym Energy into the existing Ratio Health/TBS metrics row.
- Tightened section, recommendation, divider, and stat-row spacing on Overview only.
- Replaced the repeated full specialist disclaimer with a compact reminder; the complete explanation remains in Info and Settings.
- Preserved the wider spacing and readability of every other tab.

## Version 5.1.0

This release adds persistent weekly gym-energy tracking and refreshes GymIQ's interface and in-product documentation.

### Added

- Added a persistent counter for energy decreases observed from gym training while GymIQ is active on Torn's gym page.
- Added automatic weekly boundaries at Sunday 18:00 Torn City Time. TCT follows UTC year-round, so the reset does not shift for daylight-saving time.
- Added multi-tab event deduplication for identical near-simultaneous energy transitions.
- Added a manual weekly-counter reset in Settings.
- Added automated tests for reset boundaries, stale-state normalization, transition counting, duplicate suppression, post-boundary accounting, and the updated Info/Settings content.

### Improved

- Added the weekly-energy total and next reset to Overview, then integrated it into the top metrics row to preserve access to Torn's training controls with less scrolling.
- Tightened spacing only within Overview and shortened its repeated specialist disclaimer; full tracker and eligibility explanations remain in Settings and Info.
- Rewrote Info to explain target ratios, symmetric health scoring, specialist-gym estimates, incomplete-data behavior, recommendation priorities, history retention, and tracking limitations.
- Reworked Settings to describe what War Mode changes, show tracker state, and state the observational limits of energy tracking.
- Clarified throughout the interface that specialist-gym results check stat rules only; GymIQ cannot detect prerequisite unlocks or purchased memberships.
- Increased text contrast, replaced most body text with a readable system font, enlarged controls, widened the panel, and improved narrow-screen layout.

### Tracking scope

The weekly counter does not query historical energy use. It counts only energy decreases GymIQ observes while running on the gym page, so training performed before installation, while inactive, or away from the page cannot be recovered.

## Version 5.0.0

This release corrects the ratio engine and adds automated regression coverage for the calculations that drive GymIQ's guidance.

### Corrected

- Corrected Hank's role mapping for every high-stat choice. Hank now uses the opposite two-stat specialist gym, with the high stat's natural partner as the dump stat.
- Updated the built-in preferred boundaries to Baldr `100:80:72:72` and Hank `100:80:80:28 max`.
- Replaced the fixed Hank dump thresholds with a target that scales with the selected high stat.
- Fixed ratio health so over-target stats reduce the headline score instead of allowing a false `A+`.
- Fixed `Train Next` so an on-target build has no recommendation and an over-target build recommends raising the high stat only when that can rebalance the ratio.
- Prevented incomplete stat reads from producing authoritative grades or recommendations or a numeric TBS export.
- Preserved legitimate tiny stats instead of rejecting values below 0.1% of the maximum.
- Replaced ambiguous “largest nearby number” text parsing with a conservative fallback that refuses conflicting values.
- Corrected history to use fixed one-hour periods; continuous training now creates later snapshots instead of extending one sliding period forever.
- Fixed Clear History so it no longer recreates the current snapshot immediately.
- Validated loaded settings, custom multipliers, and history entries before use.
- Restricted train detection to energy-labelled DOM elements, removed the old 1,000-energy ceiling, and debounced mutation bursts.
- Bounded missing-stat background retries and added recovery when Torn replaces the panel's host subtree.
- Unified initial and live What-If rendering so both paths always use the same calculation and markup.

### Added

- Added estimated access checks for the relevant single-stat and two-stat specialist gyms using Torn's published `1.25x` requirements.
- Added boundary warnings so users know when they technically qualify but have almost no safety margin.
- Added 28 dependency-free automated tests covering Baldr and Hank for all four high stats, eligibility boundaries, grades, dump behavior, recommendations, persistence/history validation, energy detection, incomplete data, parsing, and rendered output.
- Added source/installable-file synchronization and syntax checks through `npm run check`.

### Important behavior change

The old Baldr targets used `100:80:60:60`, and the old Hank implementation treated the dump target as absolute zero. Version 5.0.0 uses the maintained balanced boundary examples instead. Exact gym boundaries leave no room for rounding or the next train, so GymIQ now explicitly warns users to build a safety margin.

## Version 4.5.1

This update focuses on stability, readability, and TornPDA usability.

### Fixed

- Fixed the Export tab crashing because the export renderer was missing.
- Fixed the What-If tab so the full projection updates live while typing.
- Fixed custom ratio saving so `0` values are preserved correctly for dump stats.
- Fixed low-stat accounts being misread or treated as unreadable.
- Fixed history noise from duplicate snapshots during simple panel re-renders.
- Fixed copy feedback so the script no longer claims export text was copied when the platform blocks clipboard access.

### Improved

- Cleaned up all broken/misencoded UI text that could appear as strange symbols.
- Replaced fragile emoji-based labels with plain text labels for better compatibility.
- Hardened style injection and panel attachment for alternate webviews like TornPDA.
- Cleaned up the source file so comments and UI text are readable again.

### TornPDA

- GymIQ is more tolerant of TornPDA quirks now.
- TornPDA users should set script injection time to `END`.
- On some TornPDA installs, clipboard support may still be limited by the app/webview. If export copy does not work, users can still manually copy the text from the Export tab.

### Notes

- This script only runs on Torn's gym page: `https://www.torn.com/gym.php*`
- If the panel does not appear after updating, refresh the gym page once.
