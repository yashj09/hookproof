// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {CommonBase} from "forge-std/Base.sol";
import {console2} from "forge-std/console2.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolId} from "@uniswap/v4-core/src/types/PoolId.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {Chains} from "../src/Chains.sol";
import {CheckedSwap} from "../src/CheckedSwap.sol";
import {HookBond} from "../src/HookBond.sol";
import {ProbeVerifier} from "../src/ProbeVerifier.sol";
import {Verdict} from "../src/Verdict.sol";
import {HonestHook, FeeTakerHook, RouterOnlyHook, SenderDiscriminatorHook} from "../src/demo/DemoHooks.sol";
import {DemoLiquidity} from "../src/demo/DemoLiquidity.sol";
import {DemoToken} from "../src/demo/DemoToken.sol";

struct Demo {
    ProbeVerifier verifier;
    CheckedSwap checkedSwap;
    address usd;
    address tkn;
    address honest;
    address feeTaker;
    address routerOnly;
    address discriminator;
}

// Shared by the scripts and the fork test. Every state-changing call is made by the current
// broadcaster (scripts) or pranked sender (tests).
abstract contract DemoActions is CommonBase {
    uint24 internal constant POOL_FEE = 500;
    int24 internal constant TICK_SPACING = 10;
    uint256 internal constant BOND = 0.001 ether;
    uint128 internal constant PROBE_AMOUNT = 10e6;
    uint16 internal constant CHECKED_MAX_TAKE_BPS = 50;
    // probe() requires 2.1M gas left before each of its three observations, far above what it ends up using,
    // so the gas limit cannot come from an estimate of gas used.
    uint256 internal constant PROBE_GAS = 6_000_000;

    uint256 private constant DEPLOYER_MINT_UNITS = 100_000;
    // 1e18 of full-range liquidity at 1 hpUSD = 1 hpTKN is about one million of each token.
    int256 private constant LIQUIDITY = 1e18;
    int24 private constant MAX_USABLE_TICK = 887_270;

    function _setup(ProbeVerifier verifier, CheckedSwap checkedSwap) internal returns (Demo memory demo) {
        (, address deployer,) = vm.readCallers();
        demo.verifier = verifier;
        demo.checkedSwap = checkedSwap;
        demo.usd = address(new DemoToken("Hookproof Test USD", "hpUSD", 6));
        demo.tkn = address(new DemoToken("Hookproof Test Token", "hpTKN", 18));
        demo.honest = _deployHook(type(HonestHook).creationCode, Hooks.AFTER_SWAP_FLAG);
        demo.feeTaker =
            _deployHook(type(FeeTakerHook).creationCode, Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG);
        demo.routerOnly = _deployHook(type(RouterOnlyHook).creationCode, Hooks.BEFORE_SWAP_FLAG);
        demo.discriminator = _deployHook(
            type(SenderDiscriminatorHook).creationCode, Hooks.AFTER_SWAP_FLAG | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
        );

        DemoLiquidity liquidity = new DemoLiquidity();
        // sqrt(1e12) = 1e6 prices one whole hpUSD (6 decimals) at one whole hpTKN (18 decimals).
        uint160 sqrtPriceX96 = demo.usd < demo.tkn ? uint160(1e6 << 96) : uint160((uint256(1) << 96) / 1e6);
        ModifyLiquidityParams memory position =
            ModifyLiquidityParams(-MAX_USABLE_TICK, MAX_USABLE_TICK, LIQUIDITY, bytes32(0));
        address[4] memory hooks = [demo.honest, demo.feeTaker, demo.routerOnly, demo.discriminator];
        for (uint256 i; i < hooks.length; ++i) {
            liquidity.seed(_key(demo, hooks[i]), sqrtPriceX96, position);
        }

        DemoToken(demo.usd).mint(deployer, DEPLOYER_MINT_UNITS * 1e6);
        DemoToken(demo.tkn).mint(deployer, DEPLOYER_MINT_UNITS * 1e18);
        DemoToken(demo.usd).approve(address(verifier), type(uint256).max);
        DemoToken(demo.usd).approve(address(checkedSwap), type(uint256).max);
        DemoToken(demo.tkn).approve(address(verifier), type(uint256).max);
        DemoToken(demo.tkn).approve(address(checkedSwap), type(uint256).max);

        HookBond bond = verifier.bond();
        bond.postBond{value: BOND}(_key(demo, demo.feeTaker), 0);
        bond.postBond{value: BOND}(_key(demo, demo.discriminator), 0);
    }

    // Order: honest, fee taker, router only, sender discriminator, then one CheckedSwap on the honest pool.
    function _probe(Demo memory demo) internal returns (Verdict[4] memory verdicts, uint128 checkedDelivered) {
        bool usdIn = demo.usd < demo.tkn;
        address[4] memory hooks = [demo.honest, demo.feeTaker, demo.routerOnly, demo.discriminator];
        for (uint256 i; i < hooks.length; ++i) {
            demo.verifier.probe{gas: PROBE_GAS}(_key(demo, hooks[i]), usdIn, PROBE_AMOUNT, "");
            verdicts[i] = demo.verifier.latest(hooks[i]);
        }
        checkedDelivered = demo.checkedSwap.swap(_key(demo, demo.honest), usdIn, PROBE_AMOUNT, CHECKED_MAX_TAKE_BPS, 0);
    }

    function _key(Demo memory demo, address hook) internal pure returns (PoolKey memory) {
        (address token0, address token1) = demo.usd < demo.tkn ? (demo.usd, demo.tkn) : (demo.tkn, demo.usd);
        return PoolKey(Currency.wrap(token0), Currency.wrap(token1), POOL_FEE, TICK_SPACING, IHooks(hook));
    }

    function _poolId(Demo memory demo, address hook) internal pure returns (bytes32) {
        return PoolId.unwrap(_key(demo, hook).toId());
    }

    // v4 reads a hook's permissions from the low 14 bits of its address, so the salt is mined until they match.
    function _deployHook(bytes memory initCode, uint160 permissions) private returns (address hook) {
        bytes32 initCodeHash = keccak256(initCode);
        bytes32 salt;
        while (true) {
            hook = vm.computeCreate2Address(salt, initCodeHash, CREATE2_FACTORY);
            if (uint160(hook) & Hooks.ALL_HOOK_MASK == permissions) break;
            salt = bytes32(uint256(salt) + 1);
        }
        if (hook.code.length != 0) return hook;
        (bool ok,) = CREATE2_FACTORY.call(abi.encodePacked(salt, initCode));
        require(ok && hook.code.length != 0, "hook deployment failed");
    }

    function _write(Demo memory demo, address deployer, string memory path) internal {
        string memory pools = "pools";
        vm.serializeString(pools, "honest", _poolJson(demo, demo.honest, "honest"));
        vm.serializeString(pools, "feeTaker", _poolJson(demo, demo.feeTaker, "feeTaker"));
        vm.serializeString(pools, "routerOnly", _poolJson(demo, demo.routerOnly, "routerOnly"));
        string memory poolsJson = vm.serializeString(
            pools, "senderDiscriminator", _poolJson(demo, demo.discriminator, "senderDiscriminator")
        );

        string memory tokens = "tokens";
        vm.serializeAddress(tokens, "hpUSD", demo.usd);
        string memory tokensJson = vm.serializeAddress(tokens, "hpTKN", demo.tkn);

        string memory root = "root";
        vm.serializeUint(root, "chainId", block.chainid);
        vm.serializeAddress(root, "deployer", deployer);
        vm.serializeAddress(root, "poolManager", Chains.poolManager());
        vm.serializeAddress(root, "universalRouter", Chains.universalRouter());
        vm.serializeAddress(root, "quoter", Chains.quoter());
        vm.serializeAddress(root, "stateView", Chains.stateView());
        vm.serializeAddress(root, "permit2", Chains.PERMIT2);
        vm.serializeAddress(root, "probeVerifier", address(demo.verifier));
        vm.serializeAddress(root, "hookBond", address(demo.verifier.bond()));
        vm.serializeAddress(root, "checkedSwap", address(demo.checkedSwap));
        vm.serializeString(root, "tokens", tokensJson);
        vm.writeJson(vm.serializeString(root, "pools", poolsJson), path);
    }

    function _read(string memory path) internal view returns (Demo memory demo) {
        string memory json = vm.readFile(path);
        require(vm.parseJsonUint(json, ".chainId") == block.chainid, "deployment file is for another chain");
        demo.verifier = ProbeVerifier(payable(vm.parseJsonAddress(json, ".probeVerifier")));
        demo.checkedSwap = CheckedSwap(vm.parseJsonAddress(json, ".checkedSwap"));
        demo.usd = vm.parseJsonAddress(json, ".tokens.hpUSD");
        demo.tkn = vm.parseJsonAddress(json, ".tokens.hpTKN");
        demo.honest = vm.parseJsonAddress(json, ".pools.honest.hook");
        demo.feeTaker = vm.parseJsonAddress(json, ".pools.feeTaker.hook");
        demo.routerOnly = vm.parseJsonAddress(json, ".pools.routerOnly.hook");
        demo.discriminator = vm.parseJsonAddress(json, ".pools.senderDiscriminator.hook");
    }

    function _poolJson(Demo memory demo, address hook, string memory name) private returns (string memory) {
        PoolKey memory key = _key(demo, hook);
        console2.log(name, "hook", hook);
        console2.log(name, "poolId", vm.toString(_poolId(demo, hook)));
        vm.serializeAddress(name, "hook", hook);
        vm.serializeBytes32(name, "poolId", _poolId(demo, hook));
        vm.serializeAddress(name, "currency0", Currency.unwrap(key.currency0));
        vm.serializeAddress(name, "currency1", Currency.unwrap(key.currency1));
        vm.serializeUint(name, "fee", key.fee);
        return vm.serializeInt(name, "tickSpacing", key.tickSpacing);
    }
}
