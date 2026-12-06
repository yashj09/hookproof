# Lane W2: the Agents page

Folder: `web/` (not `web/app/api/mcp/`, another lane owns it). Read /Users/yashj/.claude/skills/shadcn/SKILL.md, specs/lane-common.md, specs/agentic-interfaces.md, ens/gateway/agents.ts (readAgentRecord, listAgents; import, do not copy), contracts/deployments/base-sepolia.json (now has `probeBounty`, `predictionBook`; update the bundled copy via the sync script), and the current web design (app/page.tsx, app/demo/page.tsx, components/, app/globals.css). Keep the existing visual system exactly (tokens, type, tiles, glow, number ticker, reveals), light and dark, 1440 and 390.

Build:
1. `/agents`: hero line "Agents measure. Contracts keep score." with one sentence; a stat strip (agents, probes recorded, bounties open in ETH, bounties paid); an **agent leaderboard** read live from Base Sepolia (ENS name `<address>.prober.hookproof.eth` shortened, probes, slashes won, bounties claimed + ETH, predictions scored and mean error, last probe block), ranked by probes then accuracy; **open bounties** as tiles (pool name, amount, posted block, "claim by probing"); and a **"Connect your agent"** panel with the copyable `claude mcp add --transport http hookproof https://hookproof-three.vercel.app/api/mcp` command, the local form, and the five-step loop as icons (predict, probe, score, claim, swap with a limit). Empty states when nothing exists yet.
2. `/agents/[address]`: one agent's record as a status card (big numbers), its ENS name and the ENS text records resolved on Sepolia when they answer, and its probes with links to the verdict and explorer.
3. Nav: add "Agents". Home: replace the low-value 99.6% ring tile with an "Agents" tile (live agent count and open bounty total) linking to `/agents`, and add one short line under the hero subtitle naming the agent angle. /demo: a small line per verdict "probed by <agent ens>".
4. Do not change numbers, data paths or the swap flow. Never the words malicious/scam.

Prove: `pnpm build` passes; screenshots of /agents, /agents/0x33014845047C61CCF1672b7F6766C5Cc00999C09 and / at 1440 and 390, light and dark, into web/.cache/agents/, looked at and fixed. Final report per lane-common.md.
