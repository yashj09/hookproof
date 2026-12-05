// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {SafeTransferLib} from "solmate/src/utils/SafeTransferLib.sol";
import {ProbeSwap, SwapRequest} from "./ProbeSwap.sol";

interface IUniversalRouter {
    error V4TooLittleReceived(uint256 minimum, uint256 received);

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

    bytes1 private constant V4_SWAP = 0x10;
    bytes1 private constant SWAP_EXACT_IN_SINGLE = 0x06;
    bytes1 private constant SETTLE_ALL = 0x0c;
    bytes1 private constant TAKE = 0x0e;

    address private immutable verifier = msg.sender;

    error Unauthorized();
    error InvalidObservation();

    receive() external payable {}

    function execute(SwapRequest calldata request) external payable returns (uint128 amountOut) {
        if (msg.sender != verifier) revert Unauthorized();
        Currency input = request.input();
        Currency output = request.output();
        if (!input.isAddressZero()) {
            address token = Currency.unwrap(input);
            ERC20(token).safeApprove(address(BASE_PERMIT2), request.amountIn);
            BASE_PERMIT2.approve(token, address(BASE_ROUTER), request.amountIn, uint48(block.timestamp));
        }

        IUniversalRouter.ExactInputSingleParams memory swapParams = IUniversalRouter.ExactInputSingleParams(
            request.key, request.zeroForOne, request.amountIn, type(uint128).max, request.hookData
        );
        bytes memory actionCodes = abi.encodePacked(SWAP_EXACT_IN_SINGLE, SETTLE_ALL);
        bytes[] memory actions = new bytes[](2);
        actions[0] = abi.encode(swapParams);
        actions[1] = abi.encode(input, uint256(request.amountIn));
        bytes[] memory commands = new bytes[](1);
        commands[0] = abi.encode(actionCodes, actions);

        // The swap slippage check exposes the caller delta before any output token transfer.
        try BASE_ROUTER.execute{value: msg.value}(abi.encodePacked(V4_SWAP), commands, block.timestamp) {
            revert InvalidObservation();
        } catch (bytes memory reason) {
            amountOut = _observedOutput(reason);
        }

        // Taking exactly the observed output makes any changed delta fail to settle.
        swapParams.amountOutMinimum = amountOut;
        if (amountOut != 0) {
            actions = new bytes[](3);
            actions[1] = abi.encode(input, uint256(request.amountIn));
            actions[2] = abi.encode(output, address(this), uint256(amountOut));
            actionCodes = abi.encodePacked(actionCodes, TAKE);
        }
        actions[0] = abi.encode(swapParams);
        commands[0] = abi.encode(actionCodes, actions);
        BASE_ROUTER.execute{value: msg.value}(abi.encodePacked(V4_SWAP), commands, block.timestamp);
    }

    function _observedOutput(bytes memory reason) private pure returns (uint128) {
        if (reason.length != 68) revert InvalidObservation();
        bytes4 selector;
        uint256 minimum;
        uint256 received;
        assembly ("memory-safe") {
            selector := mload(add(reason, 32))
            minimum := mload(add(reason, 36))
            received := mload(add(reason, 68))
        }
        if (
            selector != IUniversalRouter.V4TooLittleReceived.selector || minimum != type(uint128).max
                || received > uint128(type(int128).max)
        ) revert InvalidObservation();
        return uint128(received);
    }
}
