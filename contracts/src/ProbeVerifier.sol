// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Clones} from "openzeppelin-contracts/contracts/proxy/Clones.sol";
import {Chains} from "./Chains.sol";
import {HookBond} from "./HookBond.sol";
import {ProbeProxy} from "./ProbeProxy.sol";
import {RouterProbe, IUniversalRouter, IPermit2} from "./RouterProbe.sol";
import {ProbeSwap, SwapRequest, TransientLock} from "./ProbeSwap.sol";
import {
    IVerdictRegistry,
    Verdict,
    FLAG_SENDER_DISCRIMINATION,
    FLAG_QUOTE_MISMATCH,
    FLAG_TAKE_OVER_CORE,
    FLAG_EXCEEDS_DECLARED,
    TAKE_TOLERANCE_BPS,
    ROUTER_PATH_REFUSED,
    FRESH_PATH_REFUSED,
    SENDER_PATH_FAILURES,
    isSlashable
} from "./Verdict.sol";

interface IV4Quoter {
    function quoteExactInputSingle(SwapRequest calldata request) external returns (uint256, uint256);
}

contract ProbeVerifier is IVerdictRegistry, TransientLock {
    using ProbeSwap for SwapRequest;
    using Clones for address;

    IPoolManager public immutable POOL_MANAGER = IPoolManager(Chains.poolManager());
    IV4Quoter public immutable QUOTER = IV4Quoter(Chains.quoter());
    IUniversalRouter public immutable ROUTER = IUniversalRouter(Chains.universalRouter());
    IPermit2 public constant PERMIT2 = IPermit2(Chains.PERMIT2);
    uint8 public constant QUOTER_REFUSED = 1;
    uint8 public constant ROUTER_REFUSED = ROUTER_PATH_REFUSED;
    uint8 public constant FRESH_REFUSED = FRESH_PATH_REFUSED;

    uint256 private constant PATH_GAS = 2_000_000;
    HookBond public immutable bond;
    ProbeProxy private immutable proxyImplementation;
    RouterProbe public immutable routerProbe;
    mapping(address hook => Verdict[]) public verdicts;
    mapping(uint32 probeId => address) public proberOf;
    mapping(uint32 probeId => uint8) public pathFailures;
    mapping(uint32 probeId => uint128) public deliveredOut;
    uint32 private nextProbeId;

    enum RealPath {
        FRESH,
        ROUTER
    }

    mapping(uint32 probeId => RealPath) public realPath;

    error OnlySelf();
    error UnexpectedObservation();
    error InsufficientObservationGas();
    error RouterResult(uint128 amount);
    error RouterFailed();
    error BothSwapPathsFailed(bytes freshReason, bytes routerReason);

    event Probed(
        address indexed hook,
        bytes32 indexed poolId,
        uint32 indexed probeId,
        address prober,
        uint8 flags,
        uint16 takeBps
    );

    constructor() {
        bond = new HookBond(this);
        proxyImplementation = new ProbeProxy(POOL_MANAGER);
        routerProbe = new RouterProbe();
    }

    receive() external payable {}

    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf();
        _;
    }

    function verdictCount(address hook) external view returns (uint256) {
        return verdicts[hook].length;
    }

    function latest(address hook) external view returns (Verdict memory verdict) {
        uint256 count = verdicts[hook].length;
        if (count != 0) verdict = verdicts[hook][count - 1];
    }

    function probe(PoolKey calldata key, bool zeroForOne, uint128 amountIn, bytes calldata hookData)
        external
        payable
        nonReentrant
        returns (uint32 probeId)
    {
        SwapRequest memory request = SwapRequest(key, zeroForOne, amountIn, hookData);
        request.fund(address(this));
        uint128 coreOut = request.coreOut(POOL_MANAGER);
        probeId = ++nextProbeId;

        Verdict memory verdict;
        verdict.hook = address(request.key.hooks);
        verdict.poolId = PoolId.unwrap(request.key.toId());
        verdict.blockNumber = uint64(block.number);
        verdict.probeId = probeId;
        verdict.zeroForOne = request.zeroForOne;
        verdict.amountIn = request.amountIn;
        verdict.coreOut = coreOut;

        uint8 failures;
        (bool ok, uint128 quoted) = _quote(request);
        verdict.quoterOut = quoted;
        if (!ok) failures |= QUOTER_REFUSED;
        (ok, verdict.freshOut) = _fresh(request, probeId);
        if (!ok) failures |= FRESH_REFUSED;
        (ok, verdict.routerOut) = _route(request);
        if (!ok) failures |= ROUTER_REFUSED;

        (verdict.actualOut, deliveredOut[probeId]) = _execute(request, probeId);

        verdict.takeVsCore = int256(uint256(verdict.coreOut)) - int256(uint256(verdict.actualOut));
        if (verdict.takeVsCore > 0) {
            verdict.takeBps = uint16(uint256(verdict.takeVsCore) * 10_000 / verdict.coreOut);
        }
        verdict.flags = _flags(verdict, failures);

        verdicts[verdict.hook].push(verdict);
        proberOf[probeId] = msg.sender;
        if (failures != 0) pathFailures[probeId] = failures;
        if (isSlashable(verdict.flags, failures)) bond.slash(verdict.poolId, probeId);
        emit Probed(verdict.hook, verdict.poolId, probeId, msg.sender, verdict.flags, verdict.takeBps);
    }

    function _execute(SwapRequest memory request, uint32 probeId) private returns (uint128, uint128) {
        try this.executeFresh(request, probeId, msg.sender, msg.value) returns (uint128 actualOut, uint128 delivered) {
            return (actualOut, delivered);
        } catch (bytes memory freshReason) {
            try this.executeRouter(request, msg.sender, msg.value) returns (uint128 actualOut, uint128 delivered) {
                realPath[probeId] = RealPath.ROUTER;
                return (actualOut, delivered);
            } catch (bytes memory routerReason) {
                revert BothSwapPathsFailed(freshReason, routerReason);
            }
        }
    }

    function executeFresh(SwapRequest calldata request, uint32 probeId, address recipient, uint256 nativeValue)
        external
        onlySelf
        returns (uint128, uint128)
    {
        ProbeProxy proxy = _clone(uint256(probeId) * 2 + 1);
        Currency input = request.input();
        if (!input.isAddressZero()) input.transfer(address(proxy), request.amountIn);
        return proxy.execute{value: nativeValue}(request, recipient);
    }

    function observeFresh(SwapRequest calldata request, uint32 probeId) external onlySelf {
        ProbeProxy proxy = _clone(uint256(probeId) * 2);
        proxy.preview(request);
    }

    function observeRouter(SwapRequest calldata request, uint256 nativeValue) external onlySelf {
        // Only the outer frame can report an observation. Failed token or router calls cannot forge it.
        try this.executeRouter(request, address(routerProbe), nativeValue) returns (uint128 amount, uint128) {
            revert RouterResult(amount);
        } catch {
            revert RouterFailed();
        }
    }

    function executeRouter(SwapRequest calldata request, address recipient, uint256 nativeValue)
        external
        onlySelf
        returns (uint128, uint128)
    {
        Currency input = request.input();
        if (!input.isAddressZero()) {
            address receiver = address(routerProbe);
            uint256 beforeBalance = input.balanceOf(receiver);
            input.transfer(receiver, request.amountIn);
            if (input.balanceOf(receiver) != beforeBalance + request.amountIn) revert ProbeSwap.InvalidAmountIn();
        }
        return routerProbe.execute{value: nativeValue}(request, recipient);
    }

    function _clone(uint256 salt) private returns (ProbeProxy) {
        return ProbeProxy(payable(address(proxyImplementation).cloneDeterministic(bytes32(salt))));
    }

    function _quote(SwapRequest memory request) private returns (bool, uint128) {
        _requireObservationGas();
        try QUOTER.quoteExactInputSingle{gas: PATH_GAS}(request) returns (uint256 amount, uint256) {
            if (amount > type(uint128).max) return (false, 0);
            return (true, uint128(amount));
        } catch {
            return (false, 0);
        }
    }

    function _fresh(SwapRequest memory request, uint32 probeId) private returns (bool, uint128) {
        _requireObservationGas();
        try this.observeFresh{gas: PATH_GAS}(request, probeId) {
            revert UnexpectedObservation();
        } catch (bytes memory reason) {
            (bytes4 selector, uint256 value) = _observation(reason);
            if (selector != ProbeProxy.PreviewDelta.selector) return (false, 0);
            BalanceDelta delta = BalanceDelta.wrap(int256(value));
            return (true, uint128(request.zeroForOne ? delta.amount1() : delta.amount0()));
        }
    }

    function _route(SwapRequest memory request) private returns (bool, uint128) {
        _requireObservationGas();
        try this.observeRouter{gas: PATH_GAS}(request, msg.value) {
            revert UnexpectedObservation();
        } catch (bytes memory reason) {
            (bytes4 selector, uint256 value) = _observation(reason);
            if (selector == RouterResult.selector) return (true, uint128(value));
            return (false, 0);
        }
    }

    function _requireObservationGas() private view {
        if (gasleft() < PATH_GAS + 100_000) revert InsufficientObservationGas();
    }

    function _observation(bytes memory reason) private pure returns (bytes4 selector, uint256 value) {
        if (reason.length != 36) return (bytes4(0), 0);
        assembly ("memory-safe") {
            selector := mload(add(reason, 32))
            value := mload(add(reason, 36))
        }
    }

    function _flags(Verdict memory verdict, uint8 failures) private view returns (uint8 flags) {
        uint8 senderFailures = failures & SENDER_PATH_FAILURES;
        if (
            senderFailures == FRESH_REFUSED || senderFailures == ROUTER_REFUSED
                || (senderFailures == 0 && _differs(verdict.freshOut, verdict.routerOut))
        ) flags |= FLAG_SENDER_DISCRIMINATION;
        if (failures & QUOTER_REFUSED == 0 && _differs(verdict.quoterOut, verdict.actualOut)) {
            flags |= FLAG_QUOTE_MISMATCH;
        }
        if (verdict.takeBps > TAKE_TOLERANCE_BPS) flags |= FLAG_TAKE_OVER_CORE;
        if (bond.exceedsDeclared(verdict.poolId, verdict.takeBps)) flags |= FLAG_EXCEEDS_DECLARED;
    }

    function _differs(uint128 a, uint128 b) private pure returns (bool) {
        (uint128 high, uint128 low) = a > b ? (a, b) : (b, a);
        return high - low > high / 1_000_000;
    }
}
