# Parity with the TypeScript version

The TypeScript version is `packages/sugar` in OxFrancesco/BeeGreat, with the review fixes of December 2026. **Same** means the command corpus or a harness compared both versions exactly. **Works** means it was tested, but not compared output for output.

Since December 2026 this CLI has its own short forms, terminal output, help and error texts. **Same** below still holds for every command line the TypeScript CLI accepts: piped, or with `--json`, it prints the same JSON.

## Commands

| Command | Flags | State | Notes |
|---|---|---|---|
| `aero tui` | none | Works | Rewritten. See "Terminal interface" below. |
| `aero quote` | `--chain` `--from-token` `--to-token` `--amount` `--use-decimals` | Same |  |
| `aero swap` | `--chain` `--wallet` `--from-token` `--to-token` `--amount` `--slippage` `--use-decimals` `--yes` `--dry-run` | Same |  |
| `aero pools` | `--chain` `--token0` `--token1` `--pool-type` `--full` `--limit` | Same |  |
| `aero deposit` | `--chain` `--wallet` `--pool` `--token0` `--token1` `--pool-type` `--amount0` `--amount1` `--tick-spacing` `--price-lower` `--price-upper` `--tick-lower` `--tick-upper` `--initial-price` `--slippage` `--deadline-minutes` `--use-decimals` `--yes` `--dry-run` | Same |  |
| `aero withdraw` | `--chain` `--wallet` `--pool` `--position` `--fraction` `--burn` `--no-collect` `--unwrap-native` `--slippage` `--deadline-minutes` `--yes` `--dry-run` | Same |  |
| `aero positions` | `--chain` `--wallet` `--owner` | Same |  |
| `aero stake` | `--chain` `--wallet` `--pool` `--position` `--yes` `--dry-run` | Same |  |
| `aero unstake` | `--chain` `--wallet` `--pool` `--position` `--amount` `--yes` `--dry-run` | Same |  |
| `aero claim-emissions` | `--chain` `--wallet` `--pool` `--position` `--yes` `--dry-run` | Same |  |
| `aero claim-fees` | `--chain` `--wallet` `--pool` `--position` `--burn` `--unwrap-native` `--yes` `--dry-run` | Same |  |
| `aero create-venft` | `--chain` `--wallet` `--amount` `--lock-duration-seconds` `--use-decimals` `--yes` `--dry-run` | Same |  |
| `aero epochs-latest` | `--chain` `--pool-type` | Same |  |
| `aero epochs` | `--chain` `--lp` `--pool-type` `--limit` `--offset` | Same |  |
| `aero stocks list` | `--chain` `--wallet` | Same |  |
| `aero stocks buy` | `--chain` `--wallet` `--stock` `--amount` `--slippage` `--yes` `--dry-run` | Same |  |
| `aero stocks sell` | `--chain` `--wallet` `--stock` `--amount` `--slippage` `--yes` `--dry-run` | Same |  |
| `aero index create` | `--name` `--allocations` | Same |  |
| `aero index update` | `--name` `--allocations` | Same |  |
| `aero index list` | none | Same |  |
| `aero index show` | `--name` | Same |  |
| `aero index delete` | `--name` | Same |  |
| `aero index rebalance` | `--chain` `--wallet` `--name` `--cash` `--slippage` `--yes` `--dry-run` | Same |  |
| `aero wallet connect` | `--browser` `--chain` | Works | Browser wallets and WalletConnect v2. Sessions made by one CLI can't be used by the other. |
| `aero wallet create` | none | Works | Encrypted file only. The TypeScript CLI uses the Keychain on macOS. |
| `aero wallet restore` | none | Works |  |
| `aero wallet status` | none | Same |  |
| `aero wallet disconnect` | none | Same |  |
| `aero wallet remove` | none | Works |  |
| `aero serve` | `--config` `--execute` `--once` `--interval` `--allow-unsimulated` `--wallet` | Same |  |
| `aero alm init` | `--chain` `--wallet` `--position-id` `--strategy` `--force` `--config` | Same |  |
| `aero alm status` | `--config` `--wallet` | Same |  |
| `aero alm safe-setup` | `--safe` `--keeper` `--role` `--salt-nonce` `--out` `--config` | Same | Fails with the same message as TypeScript: Safe mode is disabled there too. |
| `aero alm recover` | `--id` | Same |  |
| `aero alm resolve` | `--id` `--note` `--position-id` | Same |  |
| `aero executions list` | none | Same |  |
| `aero executions resume` | `--id` | Works |  |
| `aero executions cancel` | `--id` | Works |  |
| `aero executions reconcile` | `--id` `--step` `--hash` `--not-sent` | Works |  |
| `aero guide` | none | Works | The texts are this CLI's own. |
| `aero balances` | `--chain` `--owner` | Not in TypeScript | The native and listed tokens a wallet holds. |
| `aero lock` | as `create-venft` | Not in TypeScript | The new name of `create-venft`, which still works. |

### Global flags

| Flag | State | Notes |
|---|---|---|
| `--help`, `-h` | Works | Own layout, with short forms and examples first. |
| `--json` | Not in TypeScript | Prints the JSON in a terminal too. |
| `--version`, `-v` | Same | |
| `--completions` | Works | bash, zsh, fish and sh, with the new commands and flags. |
| `--wizard` | Works | One question for an on/off flag, where TypeScript asks two. |
| `--log-level` | Same | For an unknown level, TypeScript exits silently and Blood says what is accepted. |

### Short forms

Plain words are read as below. An amount written this way is in whole tokens. An amount in a flag still counts the smallest unit unless `--use-decimals` is given, and giving the same value both ways is an error.

| Command | Short form |
|---|---|
| `swap`, `quote` | `<amount> <from> <to>`, also `0.1 ETH to USDC` and `0.1 ETH/USDC` |
| `pools` | `[token] [token]` or `ETH/USDC` |
| `deposit` | `<pool> <amount> <token>`, or `ETH/USDC` to choose a pool in a terminal |
| `withdraw` | `<position or pool> [50%]`, also `half` and `all`. A share without `%` is refused. |
| `stake`, `unstake`, `claim-fees`, `claim-emissions` | `<position or pool>` |
| `lock` | `<amount> <time>`, with times such as `2w`, `6m`, `4y` |
| `stocks buy`, `stocks sell` | `<amount> <stock>` in either order |
| `positions`, `balances` | `[address]` |
| `epochs` | `<pool>` |
| `index ...` | `<name> [weights]` |
| `executions ...`, `alm recover`, `alm resolve` | `<id>`, and `<id> <step>` for `reconcile` |

`--chain` also takes names such as `op`, and `-c` for short. `--slippage` and `--fraction` also take percentages. A slippage of 1 or more without `%` is refused.

### Deliberate differences

- A switch never reads the word after it. TypeScript takes `--dry-run 0` as `--dry-run=false`, so a stray number could turn a preview into a transaction. Write `--dry-run=false` or `--no-dry-run`.
- In a terminal, results are tables and sentences, plans are shown before the question, missing values are asked for, and `aero` alone opens the full-screen app.
- A mistake prints what is wrong and what to write, on stderr. TypeScript prints the whole help on stdout first. The exit codes are the same.
- Without a wallet, transaction commands say so before anything else.
- Questions go to stderr, so a piped or `--json` result holds nothing else. With `--json`, missing values are an error instead of a question.

- Negative numbers can follow a flag with a space: `--tick-lower -196000`. TypeScript only takes `--tick-lower=-196000`.
- Failed pool reads in the ALM name the read instead of printing viem's text.
- Blood refuses a wallet folder that is a symlink. TypeScript does so for WalletConnect only.

## Known differences in output

- Help, errors, guides and completions. In `tests/offline.json` these cases are marked `differs`, and only their exit codes are compared.
- A chain read that the RPC refuses: both fail with exit code 1. TypeScript sometimes prints the RPC's own message with the request body, Blood prints `RPC read <name> failed`.
- Lisk was not compared. No free public RPC answered for it in December 2026.

## Terminal interface

The screens differ from TypeScript's on purpose. The reads and the plans behind them are the same.

| Tab | State | Notes |
|---|---|---|
| Swap | Works | Replaces the swap and quote forms. The price follows the amount as it is typed. |
| Pools | Works | Search, type filter, sorting, a page per pool, adding liquidity and creating a pool. |
| Positions | Works | Shows only the actions that apply to a position. The contract returns at most 200 unstaked positions. |
| Stocks | Works | Includes indices and the index editor. |
| Votes | Works | Epochs and locking. Empty since October 2026, because voting moved to the new contracts. |
| Analytics | Works | Dune loads when the tab opens, because each load spends credits. Its saved report uses another file than TypeScript's. |
| Wallet | Works | Balances, and local, browser and WalletConnect wallets. |
| Review, signing, sending | Works | Tested up to signing. |
| Mouse | Works | Clicks and the wheel. Shift and drag selects text in most terminals. |

## Saved lists and requests

The CLI and the TUI keep the pool and token lists on disk for 6 hours, and `SUGAR_NO_CACHE=1` turns that off. Quotes are sent in groups of up to 64 routes, where TypeScript sends about 5 at a time. `SUGAR_QUOTE_CALL_BYTES=1024` brings back the small groups, which the recorded comparisons need. Reads on a default public endpoint try that chain's other public endpoints when it is throttled. An endpoint set with `SUGAR_RPC_URI` has no backups.

## SDK client

| TypeScript `SugarClient` | Blood | State |
|---|---|---|
| `getPriceRequestTokens`, `filterPoolsForSwap`, `getPathsForQuote` | `get_price_request_tokens, filter_pools_for_swap, get_paths_for_quote` | Same |
| `constructor` | `Client.new, Client.with_settings` | Same |
| `buildTransaction` | `Client.tx` | Same |
| `calculateOptimalBatchSize`, `getPoolPaginator` | `Client.page_size` | Same |
| `getSwapApprovals` | part of Client.swap_from_quote | Same |
| `invalidate` | `Client.invalidate` | Same |
| `getPoolCount` | `Client.get_pool_count` | Same |
| `getBridgeFee` | `Client.get_bridge_fee` | Same |
| `getXchainFee` | `Client.get_xchain_fee` | Same |
| `getRemoteInterchainAccount` | `Client.get_remote_interchain_account` | Same |
| `getIcaHook` | `Client.get_ica_hook` | Same |
| `balanceOf` | `Client.balance_of` | Same |
| `getTokenBalance` | `Client.get_token_balance` | Same |
| `getUserIcaBalance` | `Client.get_user_ica_balance` | Same |
| `getAllTokens` | `Client.get_all_tokens` | Same |
| `getToken` | `Client.get_token` | Same |
| `getBridgeToken` | `Client.get_bridge_token` | Same |
| `getPriceConnectors` | `Client.get_price_connectors` | Same |
| `getPrices` | `Client.get_prices` | Same |
| `getRawPools` | `Client.get_raw_pools` | Same |
| `getPools` | `Client.get_pools` | Same |
| `getPoolsForSwaps` | `Client.get_pools_for_swaps` | Same |
| `getPoolByAddress` | `Client.get_pool_by_address` | Same |
| `getPoolEpochs` | `Client.get_pool_epochs` | Same |
| `getLatestPoolEpochs` | `Client.get_latest_pool_epochs` | Same |
| `supportsVeNfts` | `Client.supports_ve_nfts` | Same |
| `getVeNftContracts` | `Client.get_ve_nft_contracts` | Same |
| `getVeNfts` | `Client.get_ve_nfts` | Same |
| `getVeNft` | `Client.get_ve_nft` | Same |
| `getVeNftRewards` | `Client.get_ve_nft_rewards` | Same |
| `createVeNft` | `Client.create_ve_nft` | Same |
| `increaseVeNftAmount` | `Client.increase_ve_nft_amount` | Same |
| `extendVeNftLock` | `Client.extend_ve_nft_lock` | Same |
| `withdrawVeNft` | `Client.withdraw_ve_nft` | Same |
| `mergeVeNfts` | `Client.merge_ve_nfts` | Same |
| `splitVeNft` | `Client.split_ve_nft` | Same |
| `setVeNftPermanent` | `Client.set_ve_nft_permanent` | Same |
| `delegateVeNft` | `Client.delegate_ve_nft` | Same |
| `voteVeNft` | `Client.vote_ve_nft` | Same |
| `resetVeNftVotes` | `Client.reset_ve_nft_votes` | Same |
| `pokeVeNftVotes` | `Client.poke_ve_nft_votes` | Same |
| `depositVeNftIntoManaged` | `Client.deposit_ve_nft_into_managed` | Same |
| `withdrawVeNftFromManaged` | `Client.withdraw_ve_nft_from_managed` | Same |
| `claimVeNftRewards` | `Client.claim_ve_nft_rewards` | Same |
| `getVeNftRebase` | `Client.get_ve_nft_rebase` | Same |
| `claimVeNftRebase` | `Client.claim_ve_nft_rebase` | Same |
| `claimVeNftRebases` | `Client.claim_ve_nft_rebases` | Same |
| `getPoolRewardContracts` | `Client.get_pool_reward_contracts` | Same |
| `incentivizePool` | `Client.incentivize_pool` | Same |
| `getPositions` | `Client.get_positions` | Same |
| `getPositionById` | `Client.get_position_by_id` | Same |
| `getPositionsByPool` | `Client.get_positions_by_pool` | Same |
| `getPositionByPool` | `Client.get_position_by_pool` | Same |
| `getQuote` | `Client.get_quote` | Same |
| `checkTokenAllowance` | `Client.check_token_allowance` | Same |
| `setTokenAllowance` | `Client.set_token_allowance` | Same |
| `revokeTokenAllowance` | `Client.revoke_token_allowance` | Same |
| `revokePermit2Allowance` | `Client.revoke_permit2_allowance` | Same |
| `bridge` | `Client.bridge` | Same |
| `swap` | `Client.swap` | Same |
| `swapBasketFromQuotes` | `Client.swap_basket_from_quotes` | Same |
| `swapFromQuote` | `Client.swap_from_quote` | Same |
| `poolSpec` | `Client.pool_spec` | Same |
| `quoteBasicDeposit` | `Client.quote_basic_deposit` | Same |
| `quoteConcentratedDeposit` | `Client.quote_concentrated_deposit` | Same |
| `deposit` | `Client.deposit` | Same |
| `withdraw` | `Client.withdraw` | Same |
| `stake` | `Client.stake` | Same |
| `unstake` | `Client.unstake` | Same |
| `claimEmissions` | `Client.claim_emissions` | Same |
| `claimFees` | `Client.claim_fees` | Same |

## Other exports

| TypeScript | Blood | State |
|---|---|---|
| `executeSugarAction`, `executeSugarActionJson` | `execute_action` | Same |
| `ACTION_SCHEMA`, `actionSpec`, `requestParameters`, `acceptsWallet`, `validateSugarRequest` | `Action.spec`, `Action.request_params`, `Action.accepts_wallet`, `validate_request` | Same |
| `Superswap`, `createSuperswapQuote`, `buildSuperSwapData`, `hashIcaCalls`, `serializeIcaCalls`, `HttpSuperswapRelayer` | `Superswap`, `create_superswap_quote`, `build_super_swap_data`, `hash_ica_calls`, `relay_body`, `SuperswapRelayer.Http` | Same for quotes and transactions. Relaying is not tested. |
| `RoutePlanner`, `setupPlanner`, `packPath`, `findAllPaths` | `RoutePlan`, `setup_planner`, `pack_path`, `find_all_paths` | Same |
| `getChainSettings`, `getSimnetSettings`, `getKnownTokens`, `SUPPORTED_CHAIN_IDS` | `get_chain_settings`, `get_simnet_settings`, `known_tokens`, `SUPPORTED_CHAIN_IDS` | Same |
| `priceToTick`, `tickToPrice`, `nearestTick`, `sqrtRatioX96FromPrice`, `applySlippage`, `parseTokenUnits`, `normalizeDecimal` | `price_to_tick`, `tick_to_price`, `nearest_tick`, `sqrt_ratio_from_price`, `apply_slippage`, `parse_units`, `normalize_decimal` | Same |
| `SugarRpcError`, `createSugarFailoverTransport`, `rpcPolicy` | `Error` with `ErrorKind.Rpc`, `Rpc.Http(backups)`, `RpcPolicy` | Same |
| `createSugarCacheStore` | `Client` keeps its own reads; `Client.invalidate` drops them | Different shape: a cache isn't shared between clients |
| `onRpcEvent` | a layer around `Rpc`, as `Rpc.Metered` in the TUI | Different shape |
| `BaseChain`, `OPChain` and the other chain classes, `getChain…` and their `Async…` and `Simnet` forms | `Client.new(chain_id, account)` | Left out: they only pass a chain id |
| `abis` | function signatures in code | Left out: Blood encodes from the signature text |
| `Timer`, `timeIt`, `atimeIt`, `requireSupersim` | none | Left out: test helpers |
| `formatCurrency`, `formatPercentage`, `amountToKString`, `amountToMString`, `getUniqueString`, `getSalt`, `toBytes32`, `stringToBytes32`, `floatToUint256`, `parseEther`, `mapConcurrent`, `chunk`, `tupleValues`, `buildSugarArgv` | none, or a private equivalent | Left out: helpers unrelated to the protocol |
| `MockSuperswapRelayer` | a test provides its own `SuperswapRelayer` layer | Left out |
| ALM Safe mode: `roles.ts`, `safe-builders.ts` | none | Left out: only reachable behind the disabled Safe mode |
