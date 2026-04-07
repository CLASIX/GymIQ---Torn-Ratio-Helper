# GymIQ

GymIQ is a Torn userscript that analyzes your gym stats and shows how close your build is to Baldr's ratio, Hank's ratio, or a custom ratio.

## Features

- Live ratio panel on Torn's gym page
- Baldr, Hank, and custom ratio support
- Training recommendation and ratio health grading
- What-If calculator
- History snapshots
- Export tab
- Browser-friendly ASCII UI for better compatibility

## Files

- `GymIQ.user.js`: installable userscript file for browsers and GitHub raw hosting
- `GymIQ.js`: source copy
- `RELEASE_NOTES.md`: changelog
- `TORNPDA_INSTALL.md`: TornPDA-specific install notes

## Browser Install

Install the script in your userscript manager and open:

`https://www.torn.com/gym.php`

Then refresh the gym page once.

## GitHub Raw Install

After this project is pushed to GitHub, use the raw URL for `GymIQ.user.js` in your userscript manager.

Example format:

`https://raw.githubusercontent.com/<your-user>/<your-repo>/main/GymIQ.user.js`

## TornPDA

TornPDA support appears to depend heavily on TornPDA's own userscript parser and app version.

- If scripts work in TornPDA, set injection time to `END`
- If TornPDA says `no header found`, the issue is likely TornPDA-side rather than GymIQ itself
- See `TORNPDA_INSTALL.md` for the short user note

## License

MIT
