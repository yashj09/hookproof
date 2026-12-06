# Lane K: ProbeBounty and PredictionBook

Folder: `contracts/`. Read specs/lane-common.md, specs/agentic-interfaces.md, contracts/src/Verdict.sol, ProbeVerifier.sol, HookBond.sol, script/Demo.sol, script/DemoSetup.s.sol, script/DemoProbe.s.sol, test/DemoFork.t.sol.

Hookproof measures what Uniswap v4 hooks return compared with a re-run without the hook. This lane adds two small contracts that reward measurement work, exactly as specified in specs/agentic-interfaces.md. They only read the existing ProbeVerifier (constructor arg); nothing existing changes.

1. `src/ProbeBounty.sol` and `src/PredictionBook.sol` per the interface file. No owner, no upgrade path, checks-effects-interactions, pull-safe payout (if the prober rejects ETH, credit a claimable balance like HookBond does). `WITHDRAW_DELAY_BLOCKS` a constant suited to Base's ~0.2 s blocks (about 1 hour).
2. Tests on a Base Sepolia fork reusing the demo setup from test/DemoFork.t.sol: bounty posted then a fresh probe claims it (paid to the prober even when a third party calls claim); a verdict from before the bounty cannot claim; wrong pool cannot claim; double claim reverts; withdraw only after the delay and only by the poster; prediction commit then probe then score gives the right error and updates stats; scoring without an earlier commit, by a different agent's commit, or twice, reverts. Keep all 25 existing tests passing.
3. `script/DeployAgentic.s.sol`: deploys both against the ProbeVerifier in `deployments/base-sepolia.json`, adds `probeBounty` and `predictionBook` to that JSON, and posts one 0.0005 ETH bounty on each of the four demo pools. Use explicit gas limits generous enough for a real broadcast (forge under-estimates on these chains).
4. Dry-run the script on a local anvil fork of Base Sepolia (anvil dev account) and paste the output. Do not broadcast to a live network, do not read .env.

Final report per lane-common.md with full forge test output and the exact broadcast command.
