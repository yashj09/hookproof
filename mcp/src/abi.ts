import { parseAbi, parseAbiItem } from "viem";

const poolKey = "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }";
export const probed = parseAbiItem(
  "event Probed(address indexed hook, bytes32 indexed poolId, uint32 indexed probeId, address prober, uint8 flags, uint16 takeBps)",
);

export const verifierAbi = parseAbi([
  poolKey,
  "struct Verdict { address hook; bytes32 poolId; uint64 blockNumber; uint32 probeId; bool zeroForOne; uint128 amountIn; uint128 quoterOut; uint128 routerOut; uint128 freshOut; uint128 actualOut; uint128 coreOut; int256 takeVsCore; uint16 takeBps; uint8 flags; }",
  "function verdicts(address hook, uint256 index) view returns (Verdict)",
  "function verdictCount(address hook) view returns (uint256)",
  "function latest(address hook) view returns (Verdict)",
  "function pathFailures(uint32 probeId) view returns (uint8)",
  "function deliveredOut(uint32 probeId) view returns (uint128)",
  "function realPath(uint32 probeId) view returns (uint8)",
  "function probe(PoolKey key, bool zeroForOne, uint128 amountIn, bytes hookData) payable returns (uint32 probeId)",
]);

export const lensAbi = parseAbi([
  poolKey,
  "struct SimResult { int256 amount0; int256 amount1; uint160 sqrtPriceX96After; int24 tickAfter; uint32 ticksCrossed; uint24 lpFee; uint24 protocolFee; }",
  "function simulate(PoolKey key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) view returns (SimResult)",
]);

export const quoterAbi = parseAbi([
  poolKey,
  "struct QuoteExactSingleParams { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }",
  "function quoteExactInputSingle(QuoteExactSingleParams params) returns (uint256 amountOut, uint256 gasEstimate)",
]);

export const mintAbi = parseAbi(["function mint(address to, uint256 amount)"]);

export const checkedSwapAbi = parseAbi([
  poolKey,
  "function swap(PoolKey key, bool zeroForOne, uint128 amountIn, uint16 maxTakeBps, uint128 minOut) payable returns (uint128 delivered)",
  "error SenderDiscrimination(address hook)",
  "error InsufficientOutput(uint128 delivered, uint128 required)",
]);

export const predictionAbi = parseAbi([
  "function commit(bytes32 poolId, bool zeroForOne, uint16 predictedBps)",
  "function score(address hook, uint256 verdictIndex) returns (uint16 errorBps)",
  "event Committed(address indexed agent, bytes32 indexed poolId, bool zeroForOne, uint16 predictedBps)",
  "event Scored(address indexed agent, uint32 indexed probeId, uint16 predictedBps, uint16 measuredBps, uint16 errorBps)",
]);

export const bountyAbi = parseAbi([
  "function bountyCount() view returns (uint256)",
  "function bounties(uint256 id) view returns (address poster, uint96 amount, uint64 postedBlock, bool open)",
  "function poolOf(uint256 id) view returns (bytes32)",
  "function claim(uint256 bountyId, address hook, uint256 verdictIndex)",
  "function post(bytes32 poolId) payable returns (uint256 bountyId)",
  "event Posted(uint256 indexed bountyId, bytes32 indexed poolId, address indexed poster, uint256 amount)",
  "event Claimed(uint256 indexed bountyId, uint32 indexed probeId, address indexed prober, uint256 amount)",
]);
