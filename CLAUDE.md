@AGENTS.md

## Claude Code notes

- Use the task list for multi-step work and run `npm run check` before reporting a change as done.
- For UI changes, run `npm run selftest` and look at the screenshots it writes (pass an output folder as the first argument). Don't rely on unit tests alone for anything visual.
- For Android changes, run `npm run android:selftest` (emulator only). Never test on the user's phone while they use it, and never log in or send messages (AGENTS.md rule 11).
- The live self-test talks to destiny.gg. If it fails, check whether the failure is caused by live traffic or timing before changing app code. Simulated checks run while disconnected for this reason.
- The user tests logged-in features themselves. Hand them a short checklist instead of asking for credentials or cookies.
