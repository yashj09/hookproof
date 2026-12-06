# Agentic layer: shared interfaces (Sun 6 Dec)

Hookproof becomes a venue that outside agents use: they measure hooks, earn bounties, build a track record that a contract writes, and swap with a limit. All on Base Sepolia (84532); existing contracts are NOT redeployed (addresses in contracts/deployments/base-sepolia.json; ProbeVerifier 0x9fACA60275ad25DD4d16059BD5579f6F9971177D).

ProbeVerifier views used here: `verdicts(address hook, uint256 index) returns (Verdict)`, `verdictCount(hook)`, `latest(hook)`, `proberOf(uint32 probeId)`, event `Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)`. Verdict layout: contracts/src/Verdict.sol.

## ProbeBounty (new)
```solidity
struct Bounty { address poster; uint96 amount; uint64 postedBlock; bool open; }
function post(bytes32 poolId) external payable returns (uint256 bountyId);       // msg.value > 0
function claim(uint256 bountyId, address hook, uint256 verdictIndex) external;   // pays proberOf(verdict.probeId)
function withdraw(uint256 bountyId) external;                                    // poster only, after WITHDRAW_DELAY_BLOCKS, if still open
function bounties(uint256 id) external view returns (...); function bountyCount() external view returns (uint256);
function poolOf(uint256 id) external view returns (bytes32);
function earned(address agent) external view returns (uint256 totalWei, uint32 claims);
event Posted(uint256 indexed bountyId, bytes32 indexed poolId, address indexed poster, uint256 amount);
event Claimed(uint256 indexed bountyId, uint32 indexed probeId, address indexed prober, uint256 amount);
```
Claim rule: the verdict's poolId equals the bounty's pool and verdict.blockNumber > postedBlock. Anyone may call claim; the money always goes to the prober of that verdict. First valid claim closes the bounty. No owner.

## PredictionBook (new)
```solidity
function commit(bytes32 poolId, bool zeroForOne, uint16 predictedBps) external;   // overwrites the agent's open commit for that pool+direction
function score(address hook, uint256 verdictIndex) external returns (uint16 errorBps); // agent = proberOf(verdict.probeId); needs a commit by that agent for the verdict's pool+direction at a block < verdict.blockNumber; each verdict scored once
function stats(address agent) external view returns (uint32 scored, uint64 totalErrorBps, uint32 exactWithin5Bps);
event Committed(address indexed agent, bytes32 indexed poolId, bool zeroForOne, uint16 predictedBps);
event Scored(address indexed agent, uint32 indexed probeId, uint16 predictedBps, uint16 measuredBps, uint16 errorBps);
```

## Agent record (derived, read by ENS gateway, MCP and web)
```ts
type AgentRecord = {
  address: Address; ensName: string;            // <address>.prober.hookproof.eth (lowercase hex)
  probes: number; slashesWon: number;           // from Probed / HookBond slash events
  bountiesClaimed: number; bountyWei: string;   // ProbeBounty.earned
  predictions: number; meanErrorBps: number | null; within5Bps: number;  // PredictionBook.stats
  lastProbeBlock: number | null;
};
```
New addresses will be added to contracts/deployments/base-sepolia.json as `probeBounty` and `predictionBook`.
