# Lane C (Day 1): web app shell and the "Were you hooked?" read path

Folder: `web/` (Next.js App Router, TypeScript, Tailwind, shadcn/ui, viem). Deployed later to Vercel.

Use shadcn/ui properly: initialise it with the shadcn CLI and add components from the registry (`npx shadcn@latest add ...`). Compose from shadcn components; do not hand-roll buttons, inputs, cards, tables, badges or skeletons. Use the theme tokens, light and dark. Icons from lucide-react. Forms with clear validation errors.

Pages:
1. `/`: one-line pitch ("Uniswap v4 hooks can change what a swap pays. Hookproof measures it on-chain."), an input that takes a Base wallet address or an ENS name (resolve ENS on Ethereum mainnet through viem), and links to the hook leaderboard. Works with no wallet connected.
2. `/wallet/[address]`: the wallet's Uniswap v4 swaps on Base through hooked pools. Server-side data path (keep RPC URLs server-only): find the wallet's transactions (use Alchemy `alchemy_getAssetTransfers` on Base when `BASE_RPC_URL` is an Alchemy URL; otherwise show a clear "needs an indexer key" state), fetch receipts, keep PoolManager `Swap` logs (PoolManager `0x498581fF718922c3f8e6A244956aF099B2652b2b`) whose pool has a non-zero hook (resolve the PoolKey from the `Initialize` log), and list each swap: pool, hook, tokens, amounts, tx link to basescan.
   - **Take column:** the hookless output from CoreSim at block N-1, called through `eth_call` with a state override that puts the CoreSimLens runtime bytecode at `0x00000000000000000000000000000000C0DE51A1` (see specs/interfaces.md). Lane B is building CoreSimLens tonight; read the bytecode from `../contracts/out/CoreSimLens.sol/CoreSimLens.json` at build time when it exists, and until then show "pending" in that column behind a single function boundary (`lib/coresim.ts`) so wiring it later is a one-file change. Mark a swap "approximate" when another swap hit the same pool earlier in the same block.
3. `/hooks`: a leaderboard read from `web/data/hooked-pools.json` (the orchestrator copies it from lane A; until then use an empty state, not mock data).
4. `/hook/[address]`: a verdict page shell for Day 2 that shows the hook's pools and "no probe yet".

No fake data anywhere: empty and loading states instead of mocks. `pnpm build` must pass; show the real output of `pnpm build` and of fetching `/wallet/<some real Base address with v4 hooked swaps>` locally (find one from PoolManager Swap logs) in your report.
