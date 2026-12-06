# Lane C6: UI polish against the shadcn skill

Folder: `web/`. Read `/Users/yashj/.claude/skills/shadcn/SKILL.md` in full first and treat its styling, composition, forms and icon rules as hard requirements. Then read specs/lane-common.md and the committed web code (every page: `/`, `/wallet/[address]`, `/hooks`, `/hook/[address]`, `/swap`).

1. Audit every page and component against the shadcn skill and fix violations (hand-rolled UI where a registry component exists, raw colors instead of theme tokens, inconsistent spacing, form patterns, icon usage, missing loading/empty/error states).
2. Make it look designed: consistent type scale, clear hierarchy on the home page (the pitch and "What we found on Base" are the demo's first 20 seconds), readable tables on mobile (the leaderboard and hook pages must not overflow the viewport at 390 px), long hex values truncated with a copy button and full value on hover, and dark mode checked.
3. Accessibility basics: headings in order, labels on inputs, focus states, link text that says where it goes.
4. Keep every number and every data path exactly as it is; this is presentation only. Keep the measured wording rule (never "malicious").

Prove it: `pnpm build` passes. Take screenshots of all five pages at 1440 px and 390 px wide, light and dark, with Playwright against `pnpm start` (use a real hook such as `0x07d8f2dfd121b10de3176deab6a8c0eaa2646acc` and a real wallet; put screenshots in `web/.cache/screens/`, which is ignored), look at them, fix what looks wrong, and list the before/after issues in your report with the screenshot paths.
