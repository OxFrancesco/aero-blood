# aero-blood

An unofficial SDK, command-line client, full-screen terminal interface, and self-hosted concentrated-liquidity ALM for Aero, written in [Blood](https://github.com/anomalyco/blood) 0.0.19. It compiles to one native binary with the SDK client, transaction builders, wallet signing, an execution journal, the ALM keeper, and the terminal interface.

This repository targets the Aero contracts live since 22 October 2026, documented in [docs/contracts.md](docs/contracts.md), and Blood is meant to become the only version.

> This is an independent project and is not affiliated with, endorsed by, sponsored by, or maintained by Aerodrome Finance, Velodrome Finance, Dromos Labs, or Mellow Protocol. References to their names and protocols describe compatibility or source attribution only. All trademarks belong to their respective owners. Third-party code remains subject to its applicable licenses.

## Warning

Blood is pre-alpha software, and its TLS and cryptography implementations are unaudited. Key derivation and signing call bitcoin-core's `libsecp256k1`, while hashes, AES, ChaCha20, X25519, Ed25519, HKDF, and TLS come from Blood itself. Do not sign with a wallet that holds funds.

## Build and run on Linux

Building requires Blood 0.0.19, `clang` 16 or newer, `lld`, and `libsecp256k1`, packaged as `libsecp256k1-dev` on Debian. `package.blood` sets the entry point to `aero.main` and links `secp256k1` through FFI.

Build the binary, price a swap, or open the full-screen app:

```sh
blood build -o aero
./aero quote 0.1 ETH USDC
./aero
```

## Using the CLI

Trading, liquidity, rewards, and staked AERO commands accept positional shorthands as well as explicit flags:

```sh
# Trading
./aero quote 0.1 ETH USDC
./aero swap 25 USDC AERO
./aero swap 25 USDC AERO --slippage 0.5% --dry-run --wallet 0xYOUR_ADDRESS
./aero stocks list
./aero stocks buy 100 NVDAc

# Liquidity
./aero pools ETH USDC
./aero deposit 0xPOOL 100 USDC
./aero deposit 0xPOOL 100 USDC --price-lower 1500 --price-upper 3000 --stake
./aero positions
./aero withdraw 12345 50%
./aero history 0xPOOL

# Rewards
./aero rewards
./aero stake 12345
./aero claim-emissions 12345
./aero claim-fees 12345
./aero unstake 12345

# Staked AERO on Base
./aero lock 100 1y
./aero lock 100 permanent
./aero stakes
./aero allocate 12 0xPOOL_A=60 0xPOOL_B=40
./aero claim-rewards 12
./aero upgrade 100

# Balances on another chain
./aero balances --chain op
```

`aero deposit` computes the matching amount of the second token when you give one side. For basic pools, pass the pool address instead of a position number to `withdraw`, `stake`, `unstake`, `claim-emissions`, and `claim-fees`. On concentrated positions, `withdraw` also accepts `--burn` to burn an emptied NFT and `--unwrap-native` to receive ETH instead of WETH.

AERO is staked on Base, and the CLI points stakes at Base pools only. After you allocate a stake, you can change its pools again after 47 hours. Use `add-to-stake`, `extend-stake`, and `unlock` to add AERO, lengthen a lock or make it permanent, or withdraw an ended stake. `aero upgrade` converts pre-October 2026 AERO into current AERO one for one on Base.

Leave a value out in an interactive terminal and `aero` prompts for it. Run `./aero --help` to list commands, `./aero <command> --help` for one command, `./aero guide` for short guides, and `./aero --completions bash`, `zsh`, or `fish` for shell completions.

### Scripts and JSON

Results print as readable tables and summaries in a terminal and as JSON when stdout is piped. Passing `--json` prints JSON in a terminal too and disables interactive prompts:

```sh
./aero quote --from-token ETH --to-token USDC --amount 0.1 --use-decimals | jq .amount_out
```

`--amount` counts the token's smallest unit unless `--use-decimals` is given. A positional amount, as in `./aero swap 0.1 ETH USDC`, is always in whole tokens. In a terminal, `aero` prints a note when it reads an amount in the smallest unit.

`--dry-run` prints an unsigned plan and signs nothing. A transaction command also stops at an unsigned plan when no wallet is connected and you pass `--wallet`, or when `--wallet` differs from the connected wallet. Without an interactive terminal to confirm in, broadcasting requires `--yes`. Browser and WalletConnect wallets still require approval in the wallet itself.

## Networks and the cache

Commands use Base unless you pass `--chain` or `-c` with a network name or chain ID:

- `base`, chain ID `8453`, default
- `op`, chain ID `10`
- `ethereum`, chain ID `1`
- `arbitrum`, chain ID `42161`
- `robinhood`, chain ID `4663`
- `ink`, chain ID `57073`
- `arc`, chain ID `5042`

Elysium is not supported yet.

`aero` reads free public RPC endpoints and tries built-in backups on chains that have them when the default endpoint is busy. Set `SUGAR_RPC_URI_<chain ID>`, such as `SUGAR_RPC_URI_8453`, to use your own RPC for one chain, or `SUGAR_RPC_URI` for all chains. When you set your own URL, reads go only to that URL.

Pool and token lists are cached in `~/.cache/aero/lists`, or `$XDG_CACHE_HOME/aero/lists` or `$AERO_CACHE_DIR/lists`, for six hours. If a token you name is missing and the saved lists are more than ten minutes old, `aero` refreshes them from the chain. Prices, balances, reserves, and quotes always come from the chain. The terminal interface also stores screen snapshots in `~/.cache/aero/snapshots` for 24 hours so views open with recent data while refreshing. Setting `SUGAR_NO_CACHE=1` turns off the list cache.

## Wallets and the execution journal

Three wallet kinds can sign reviewed plans. Wallet files and execution journals live in `~/.config/sugar-ts`, or the directory set in `SUGAR_WALLET_DIR`. `aero` sets the directory mode to `0700`, writes private files with mode `0600`, and refuses a wallet directory that is a symlink.

- Local encrypted wallet. Run `./aero wallet create` or `./aero wallet restore`. Blood seals the BIP-39 recovery phrase with scrypt and AES-256-GCM in `wallet.enc` only, never in a system keychain. Set `SUGAR_WALLET_PASSPHRASE` for non-interactive runs.
- Browser extension. Run `./aero wallet connect --browser`. Blood serves a local approval page on `127.0.0.1` for EIP-6963 browser extensions such as Rabby, with a 256-bit fragment token and origin checks.
- WalletConnect v2. Run `./aero wallet connect`, which prints a pairing link and QR code. Private keys stay in the wallet app.

An explicitly connected external wallet takes precedence over a local encrypted wallet.

`aero` writes each broadcast plan to an execution journal before any transaction goes out and updates each step as it progresses. If a submission outcome is unknown, inspect the wallet or a block explorer and reconcile the step before resuming or cancelling. Pass `--hash` to record a sent transaction hash before `./aero executions resume`, or pass `--not-sent` to reset the step to `ready`:

```sh
./aero executions list
./aero executions reconcile --id PLAN_ID --step 1 --hash 0xHASH
./aero executions reconcile --id PLAN_ID --step 1 --not-sent
./aero executions resume --id PLAN_ID
```

## Terminal interface

Run `./aero` in a terminal or `./aero tui` to open the full-screen interface. It opens on a start screen with the Aero mark and the current network's TVL, 24-hour volume, and 24-hour fees. While pools load, the start screen shows how many chain reads have finished. Its menu opens the seven tabs:

- Swap fetches live quotes as you type and shows a review screen before sending.
- Pools searches pools by token or address, filters by pool type, sorts by TVL, volume, AERO return, fee return, or name, shows a details panel on wide terminals, and offers price range presets for concentrated pools.
- Positions lists open positions with only the actions that apply to each one.
- Stocks lists tokenized stocks on Base with prices, holdings, buy and sell forms, and saved stock indices.
- Stake lists your staked AERO and pools paying stakers on Base, and opens forms to stake AERO, allocate shares across pools, claim rewards, or upgrade old AERO.
- Analytics shows five chart pages, Health, Rewards, Pools, AERO, and Rivals. It combines 24-hour on-chain data, DefiLlama data across all networks without a key, and Dune data on Base when `DUNE_API_KEY` or `SUGAR_DUNE_API_KEY` is set. Dune loads only when you open the tab.
- Wallet shows the active wallet, your address as a QR code, balances on the current network, and wallet setup actions. For a phone wallet, it lists the networks the wallet approved.

Press `1` to `7` to switch tabs when not typing, arrow keys to move, `enter` to select, `/` to search, `r` to refresh, `c` to switch networks, `?` for help, `ctrl+k` to jump anywhere, and `q` to quit. `esc` goes back one page, then to the tab bar, and then to the start screen. Mouse clicks and wheel scrolling work, and `shift+drag` selects text in most terminals.

Every screen renders as rows of text, so the test suite drives key presses without a terminal or a network.

## Play money

`./aero play` opens the full-screen app on a private local copy of Base. Every run creates a random wallet with 10 ETH, 25,000 USDC, and 10,000 AERO. `aero` builds, signs, and executes swaps, deposits, and stakes only on that copy. Pools and prices match one Base block on 23 December 2026 and change only when you trade.

It needs `anvil` from Foundry:

```sh
curl -L https://foundry.paradigm.xyz | bash && ~/.foundry/bin/foundryup
./aero play
```

The first run downloads the copy once. Afterwards it works offline and never queries a node. Missing data reads as zero, so trades in obscure pools can be refused.

`aero` signs for chain ID `31337`, which real networks reject, and never opens or changes your wallet. Quitting stops the copy and deletes the play wallet, so never send it real funds. The next run starts fresh.

## Using the SDK from Blood

Blood has no import statements. Code outside this package qualifies items with the `aero` namespace, declares capabilities in `needs`, and wires service layers at the entry point with `provide`. Reads and quotes need the HTTP reactor layers and `aero.Rpc.Http`, which takes a list of backup RPC URLs. Add `aero.Curve` when signing locally, as `src/main.blood` does.

```blood
namespace example

pub fn main() -> u8 needs { std.sys.Host } {
    let config = http.ClientReactorConfig.default()
        .with_allow_http(true)
        .with_allow_private_ips(true)
    provide {
        http.DnsLookup,
        std.tasks.PoolTasks,
        http.Client.Reactor(config),
        aero.Rpc.Http([]),
    } {
        try {
            let client = aero.Client.new(8453, .None)?
            let .Some(eth) = client.get_token("ETH")? else { return 1 }
            let .Some(usdc) = client.get_token("0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913")? else { return 1 }
            let amount_in = aero.big_to_u256(aero.parse_units("0.1", eth.decimals)?)?
            if client.get_quote(eth, usdc, amount_in)? is .Some(quote) {
                let out = aero.format_units(quote.amount_out, usdc.decimals)
                aero.say_line("0.1 ETH quotes $out USDC")
            }
            0
        } catch {
            aero.Error { message, .. } => {
                std.sys.Stdio.eprintln(message)
                1
            }
        }
    }
}
```

To depend on this package, put it and your own package in one Blood workspace. Blood accepts `grants` only at the root, so move that block from this `package.blood` to your `workspace.blood`.

Pass `.Some(owner)` to `aero.Client.new` to build unsigned transactions with methods such as `client.swap_from_quote(quote, 0.01)?`, which returns `Vec<aero.Tx>` without signing.

## How it is checked

`blood test` runs 148 unit tests in `src/*_tests.blood`. They cover ABI and math helpers, CLI parsing and shorthands, wallet crypto and storage, browser and WalletConnect protocols, execution journals, ALM strategies and recovery, and the terminal interface.

End-to-end tools in `tools/` exercise a compiled `aero` binary:

- `tools/fork_e2e.py` runs the CLI's own plans on local `anvil` forks of Base at one pinned block, chain ID `31337`, with an impersonated account, so nothing is signed and nothing can replay on a live chain. It requires `anvil`, `cast`, and `faketime`. It covers swaps, concentrated and basic deposits, staking, fee and emission claims, withdrawals, staked AERO, incentives, the old AERO upgrade, and an ALM dry run.
- `tools/fork_state.py` serves the pinned Base state to `anvil` from a cache file on disk. It traces read slots once and fetches storage in batches so repeated fork runs avoid per-slot RPC calls.
- `tools/wallet_e2e.ts` drives browser and WalletConnect wallets against localhost RPC and relay stubs with headless Chromium and the official WalletConnect SDK. It also checks journal reconciliation and ALM lock recovery.
- `tools/cli_e2e.py` runs `aero` in a real pseudo-terminal with stdout piped and checks that interactive questions never end up in piped output.

The ALM's signing path has not been run against the new Aero contracts, only its dry-run plans, and Safe execution remains disabled. Elysium is not supported yet. AERO is staked on Base, and the CLI points stakes at Base pools only.

## Layout of src/

| Area | Files |
| --- | --- |
| Core types, ABI, math and RPC | `address.blood`, `abi.blood`, `types.blood`, `models.blood`, `num.blood`, `values.blood`, `error.blood`, `rpc.blood`, `saved_lists.blood`, `json_out.blood` |
| Chain config and tokens | `config.blood`, `known_tokens.blood` |
| SDK client and protocol actions | `client.blood`, `quotes.blood`, `planner.blood`, `transactions.blood`, `stakes.blood`, `history.blood`, `balances.blood`, `stocks.blood` |
| CLI, wizard, completions and guides | `main.blood`, `actions.blood`, `schema.blood`, `cli_tree.blood`, `cli_parser.blood`, `shorthand.blood`, `prompts.blood`, `pretty.blood`, `spinner.blood`, `tokens_cli.blood`, `wizard.blood`, `completions.blood`, `guides.blood`, `terminal.blood` |
| Wallets, signing and journal | `wallet_store.blood`, `wallet_crypto.blood`, `bip39_words.blood`, `browser_wallet.blood`, `wallet_page.blood`, `walletconnect.blood`, `walletconnect_crypto.blood`, `qr.blood`, `signer.blood`, `send.blood` |
| Self-hosted ALM | `alm_commands.blood`, `alm_config.blood`, `alm_chain.blood`, `alm_engine.blood`, `alm_state.blood`, `alm_recovery.blood`, `strategy.blood`, `rebalance.blood`, `simulate.blood`, `notify.blood` |
| Terminal interface | `tui_app.blood`, `tui_home.blood`, `tui_model.blood`, `tui_form.blood`, `tui_dialog.blood`, `tui_screens.blood`, `tui_analytics.blood`, `tui_draw.blood`, `tui_chart.blood`, `tui_data.blood`, `tui_worker.blood`, `tui_run.blood` |
| Tests | `core_tests.blood`, `cli_tests.blood`, `wallet_tests.blood`, `browser_wallet_tests.blood`, `walletconnect_crypto_tests.blood`, `walletconnect_tests.blood`, `send_tests.blood`, `alm_tests.blood`, `alm_vector_tests.blood`, `tui_tests.blood` |

## Licences

Original code in this repository uses the MIT License in [LICENSE](LICENSE). Ported portions derived from Velodrome Finance's Python Sugar SDK remain under Apache-2.0 in [LICENSE.Apache-2.0](LICENSE.Apache-2.0). The binary links the system `libsecp256k1` library under MIT, and `src/bip39_words.blood` holds the MIT-licensed BIP-39 English word list.

The Aero contract sources are under the Dromos Restricted Use License. This repository calls the deployed contracts and copies none of their source.

The ALM strategies in `src/strategy.blood` replicate Mellow Protocol's `PulseStrategyModule`, and `src/alm_config.blood`, `src/alm_chain.blood`, and `src/alm_engine.blood` also reference Mellow behavior. That upstream module uses `BUSL-1.1` with a change date of 15 February 2028 and no named production-use grant. Derivative-work status and production permission remain unresolved. See [LICENSE.Mellow-BUSL-1.1](LICENSE.Mellow-BUSL-1.1) for the upstream terms.

Read [NOTICE](NOTICE) for full upstream attribution, file-level provenance, and open licensing questions, including that no permission is granted for material from the `UNLICENSED` official TypeScript SDK.
