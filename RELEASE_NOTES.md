# GymIQ Release Notes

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
