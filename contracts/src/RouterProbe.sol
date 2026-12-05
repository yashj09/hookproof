// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {SafeCast} from "@uniswap/v4-core/src/libraries/SafeCast.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {ProbeSwap, SwapRequest} from "./ProbeSwap.sol";

interface IUniversalRouter {
    struct ExactInputSingleParams {
        PoolKey poolKey;
        bool zeroForOne;
        uint128 amountIn;
        uint128 amountOutMinimum;
        bytes hookData;
    }

    function execute(bytes calldata commands, bytes[] calldata inputs, uint256 deadline) external payable;
}

interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;
}

IUniversalRouter constant BASE_ROUTER = IUniversalRouter(0x6fF5693b99212Da76ad316178A184AB56D299b43);
IPermit2 constant BASE_PERMIT2 = IPermit2(0x000000000022D473030F116dDEE9F6B43aC78BA3);

contract RouterProbe {
    using ProbeSwap for SwapRequest;
    using SafeTransferLib for ERC20;
    using SafeCast for uint256;

    bytes1 private constant V4_SWAP = 0x10;
    bytes1 private constant SWAP_EXACT_IN_SINGLE = 0x06;
    bytes1 private constant SETTLE_ALL = 0x0c;
    bytes1 private constant TAKE_ALL = 0x0f;

    address private immutable verifier = msg.sender;

    error Unauthorized();

    receive() external payable {}

    function execute(SwapRequest calldata request) external payable returns (uint128) {
        if (msg.sender != verifier) revert Unauthorized();
        Currency input = request.input();
        Currency output = request.output();
        if (!input.isAddressZero()) {
            address token = Currency.unwrap(input);
            ERC20(token).safeApprove(address(BASE_PERMIT2), request.amountIn);
            BASE_PERMIT2.approve(token, address(BASE_ROUTER), request.amountIn, uint48(block.timestamp));
        }

        bytes[] memory actions = new bytes[](3);
        actions[0] = abi.encode(
            IUniversalRouter.ExactInputSingleParams(
                request.key, request.zeroForOne, request.amountIn, 0, request.hookData
            )
        );
        actions[1] = abi.encode(input, uint256(request.amountIn));
        actions[2] = abi.encode(output, uint256(0));
        bytes[] memory commands = new bytes[](1);
        commands[0] = abi.encode(abi.encodePacked(SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL), actions);

        uint256 beforeBalance = output.balanceOfSelf();
        BASE_ROUTER.execute{value: msg.value}(abi.encodePacked(V4_SWAP), commands, block.timestamp);
        return (output.balanceOfSelf() - beforeBalance).toUint128();
    }
}
