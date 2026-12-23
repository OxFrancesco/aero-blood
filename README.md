# aero-blood

This repository ports `packages/sugar`, which holds the Aero SDK, the `aero` CLI and its terminal interface, from TypeScript to [Blood](https://github.com/anomalyco/blood) 0.0.19. It compiles to one native binary with the SDK client, transaction builders, wallet signing, the execution journal, the self-hosted ALM and a rewritten terminal UI. See [docs/parity.md](docs/parity.md) for what matches the TypeScript package and what was left out, and see the comparison report for benchmark numbers.

> This is an independent project and is not affiliated with, endorsed by, sponsored by, or maintained by Aerodrome Finance, Velodrome Finance, Dromos Labs, or Mellow Protocol. References to their names and protocols describe compatibility or source attribution only. All trademarks belong to their respective owners. Third-party code remains subject to its applicable licenses.

## Warning

Blood is pre-alpha software, and its TLS and cryptography implementations are unaudited. Key derivation and signing call bitcoin-core's `libsecp256k1`, while hashes, AES, ChaCha20, X25519 and TLS come from Blood itself. Do not sign with a wallet that holds funds.

This port targets the contracts from before Aerodrome and Velodrome became [Aero](https://app.aero.xyz/docs/security/) on 22 October 2026. Voting and emissions have stopped on those earlier contracts, no gauges are alive, and the latest-epochs call returns nothing.

## Build and run on Linux

Building requires Blood 0.0.19, `clang` 16 or newer, `lld` and `libsecp256k1`, packaged as `libsecp256k1-dev` on Debian. `package.blood` sets the entry point to `aero.main` and links `secp256k1` through FFI.

Build the binary, price a swap, or open the full-screen app:

```sh
blood build -o aero
./aero quote 0.1 ETH USDC
./aero
```

## Using the CLI

```sh
./aero swap 25 USDC AERO                  # review the plan, then confirm
./aero swap 25 USDC AERO --dry-run --wallet 0xYOUR_ADDRESS
./aero pools ETH USDC                     # the largest first
./aero deposit 0xPOOL 100 USDC            # the other amount is worked out
./aero positions
./aero withdraw 12345 50%
./aero balances --chain op
```

Leave a value out and `aero` asks for it when it runs in a terminal. `./aero --help` lists the commands, `./aero <command> --help` shows one, and `./aero guide` has short guides.

Commands use Base unless you pass `--chain`, which takes a name (`base`, `op`, `celo`, `unichain`, `lisk`, `mode`, `ink`, `soneium`, `fraxtal`, `superseed`) or a chain ID.

### For scripts

Results are readable in a terminal and JSON when the output is piped. `--json` prints the JSON in a terminal too. Every command line of the TypeScript CLI works and prints the same JSON:

```sh
./aero quote --from-token ETH --to-token USDC --amount 0.1 --use-decimals | jq .amount_out
```

`--amount` counts the token's smallest unit unless `--use-decimals` is given. An amount without a flag, as in `aero swap 0.1 ETH USDC`, is always in whole tokens. In a terminal, `aero` says so when it reads an amount in the smallest unit.

`--dry-run` prints an unsigned plan and signs nothing. A transaction command also stops at the plan when no wallet is connected and you pass `--wallet`, or when `--wallet` isn't the connected wallet. Without a terminal to confirm in, sending needs `--yes`.

### Networks and the list cache

`aero` reads free public endpoints and tries another one when the first is busy. Set `SUGAR_RPC_URI_<chain ID>`, such as `SUGAR_RPC_URI_8453`, to use your own for one chain, or `SUGAR_RPC_URI` for all.

The lists of pools and tokens are kept in `~/.cache/aero` for six hours, and read again when a token you name isn't in them. Prices, balances and quotes always come from the chain. `SUGAR_NO_CACHE=1` turns this off.

Three wallet kinds can sign reviewed plans, and all wallet files live in `~/.config/sugar-ts` or `SUGAR_WALLET_DIR`:

- Local encrypted wallet with `./aero wallet create` or `./aero wallet restore`. Blood stores the sealed recovery phrase in a 0600 file only, never in a system keychain. Set `SUGAR_WALLET_PASSPHRASE` for non-interactive runs.
- Browser extension with `./aero wallet connect --browser`. Blood serves a local approval page on `127.0.0.1` for extensions such as Rabby.
- WalletConnect v2 with `./aero wallet connect`, which prints a pairing link and QR code. Sessions created by the Blood CLI and the TypeScript CLI are not interchangeable.

Blood refuses a wallet directory that is a symlink.

Aero writes each broadcast plan to an execution journal before any transaction goes out. If a submission outcome is unknown, inspect the wallet or a block explorer and reconcile the step before resuming or cancelling. Pass `--hash` to record a sent transaction hash before `./aero executions resume`, or pass `--not-sent` to reset the step to `ready`:

```sh
./aero executions list
./aero executions reconcile --id PLAN_ID --step 1 --hash 0xHASH
./aero executions reconcile --id PLAN_ID --step 1 --not-sent
./aero executions resume --id PLAN_ID
```

## Terminal interface

Run `./aero` or `./aero tui` to open the terminal interface. It starts on Swap and puts seven tabs across the top.

- Swap gets live quotes as you type and shows a review screen before sending.
- Pools searches pools, shows a details panel, and offers price range presets for concentrated pools.
- Positions lists open positions with only the actions that apply to each one.
- Stocks covers stock trades.
- Votes covers voting.
- Analytics loads Dune data only when you open the tab and needs `DUNE_API_KEY`.
- Wallet shows your wallet and balances.

Use `1` to `7` to switch tabs, arrow keys to move, `enter` to select, `esc` to go back, `/` to search, `r` to refresh, `?` for help, `ctrl+k` to jump anywhere, and `q` to quit. The mouse works too, and `shift+drag` selects text in most terminals.

The interface draws every screen as rows of text, so the tests can press keys without a terminal or a network.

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

## How the port is checked

Command parity uses five JSON corpora in `tests/`:

- `tests/offline.json` covers help, errors, guides, completions, wallets and indices without a clock. Cases marked `differs` print this CLI's own text, so only their exit codes are compared.
- `tests/base.json` covers Base commands recorded on 22 December 2026.
- `tests/october.json` covers Base and OP commands at 8 October 2026 12:00 UTC, with live gauges, staked positions and epochs.
- `tests/alm.json` covers ALM commands.
- `tests/chains.json` covers OP, Celo and Lisk.

Each verification tool in `tools/` runs from the repository root:

- `tools/proxy.ts` records or replays JSON-RPC answers so both CLIs see the same chain: `bun tools/proxy.ts record <dir> <port>` or `bun tools/proxy.ts replay <dir> <port>`.
- `tools/compare.py` runs a corpus through both the TypeScript and Blood CLIs with `libfaketime` and reports any stdout, stderr or exit-code difference: `SUGAR_QUOTE_CALL_BYTES=1024 python3 tools/compare.py tests/base.json`. The setting makes Blood group quotes as the recordings did.
- `tools/official.py` compares Blood CLI reads against Velodrome's official Python SDK on the same recorded proxy answers: `AERO=./aero PROXY=http://127.0.0.1:8598 <venv>/bin/python tools/official.py positions epochs pools`.
- `tools/sdk_calls.ts` calls 48 SDK methods the CLI cannot reach and prints one line per call to diff against `AERO_SDK_CALLS=1 blood test src/sdk_calls_tests.blood --show-output`: `TS_PACKAGE=<BeeGreat>/packages/sugar bun tools/sdk_calls.ts`.
- `tools/bench.py` measures startup, recorded commands, peak memory, sizes, build times, line counts and live reads across both CLIs, with raw results in docs/benchmarks: `TS_PACKAGE=<BeeGreat>/packages/sugar AERO=./aero python3 tools/bench.py startup out.json`.
- `tools/bench_official/` times token lists, quotes and swap calldata in the official JavaScript SDK, our TypeScript SDK and Blood, with raw results in `docs/benchmarks/official-*.json`.
- `tools/cli_e2e.py` checks that questions stay off a piped stdout in a real terminal.
- `tools/alm_e2e.py` runs both CLIs' ALM with `--execute` against local `tools/alm_stub.ts` chains and compares output, exit codes, sent transactions, state and journals. Because the ALM only runs on real chain IDs, it signs Base transactions with the public Hardhat and Foundry test phrase for the local stub and requires `--sign`: `python3 tools/alm_e2e.py --sign`. Nothing reaches a network.
- `tools/cli_e2e.py` runs the CLI in a terminal with its output piped, answers no to every question, and checks that the pipe only gets JSON: `PROXY=http://127.0.0.1:8597 python3 tools/cli_e2e.py ./aero`.

Run `blood test` for the Blood test suite in `src/`, and run `bun <aero-blood>/tools/wallet_e2e.ts <aero-blood>/aero` from `BeeGreat/packages/sugar` to test browser, WalletConnect and reconcile flows against localhost stubs with Chromium and the official WalletConnect SDK.

## Layout of src/

| Area | Files |
| --- | --- |
| Core types, ABI, math and RPC | `address.blood`, `abi.blood`, `types.blood`, `models.blood`, `num.blood`, `error.blood`, `rpc.blood`, `saved_lists.blood`, `json_out.blood` |
| Chain config and tokens | `config.blood`, `known_tokens.blood` |
| SDK client and protocol actions | `client.blood`, `quotes.blood`, `planner.blood`, `transactions.blood`, `venfts.blood`, `balances.blood`, `superswap.blood`, `stocks.blood` |
| CLI, wizard, completions and guides | `main.blood`, `actions.blood`, `schema.blood`, `cli_tree.blood`, `cli_parser.blood`, `shorthand.blood`, `prompts.blood`, `pretty.blood`, `spinner.blood`, `aim.blood`, `tokens_cli.blood`, `wizard.blood`, `completions.blood`, `guides.blood`, `terminal.blood` |
| Wallets, signing and journal | `wallet_store.blood`, `wallet_crypto.blood`, `bip39_words.blood`, `browser_wallet.blood`, `wallet_page.blood`, `walletconnect.blood`, `walletconnect_crypto.blood`, `qr.blood`, `signer.blood`, `send.blood` |
| Self-hosted ALM | `alm_commands.blood`, `alm_config.blood`, `alm_chain.blood`, `alm_engine.blood`, `alm_state.blood`, `alm_recovery.blood`, `strategy.blood`, `rebalance.blood`, `simulate.blood`, `notify.blood` |
| Terminal interface | `tui_app.blood`, `tui_model.blood`, `tui_form.blood`, `tui_dialog.blood`, `tui_screens.blood`, `tui_analytics.blood`, `tui_draw.blood`, `tui_chart.blood`, `tui_data.blood`, `tui_worker.blood`, `tui_run.blood` |
| Tests | `core_tests.blood`, `cli_tests.blood`, `sdk_calls_tests.blood`, `wallet_tests.blood`, `browser_wallet_tests.blood`, `walletconnect_crypto_tests.blood`, `walletconnect_tests.blood`, `send_tests.blood`, `alm_tests.blood`, `alm_vector_tests.blood`, `tui_tests.blood` |

## Licences

Original code in this repository uses the MIT License in [LICENSE](LICENSE). Ported portions derived from Velodrome Finance's Python Sugar SDK remain under Apache-2.0 in [LICENSE.Apache-2.0](LICENSE.Apache-2.0). The binary links the system `libsecp256k1` library under MIT, and `src/bip39_words.blood` holds the MIT-licensed BIP-39 English word list.

The ALM strategies in `src/strategy.blood` replicate Mellow Protocol's `PulseStrategyModule`, and `src/alm_config.blood`, `src/alm_chain.blood` and `src/alm_engine.blood` also reference Mellow behavior. That upstream module uses `BUSL-1.1` with a change date of 15 February 2028 and no named production-use grant. Derivative-work status and production permission remain unresolved. See [LICENSE.Mellow-BUSL-1.1](LICENSE.Mellow-BUSL-1.1) for the upstream terms.

Read [NOTICE](NOTICE) for full upstream attribution, file-level provenance and open licensing questions, including that no permission is granted for material from the `UNLICENSED` official TypeScript SDK.
