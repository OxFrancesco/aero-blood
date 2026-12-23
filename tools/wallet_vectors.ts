// Prints src/wallet_tests.blood. The phrase is the public Hardhat/Foundry test phrase, never a real wallet.
// Run from BeeGreat/packages/sugar.
import { mnemonicToAccount } from 'viem/accounts'
import { keccak256, toHex } from 'viem'
import { sealSecret } from './src/wallet'
const phrase = 'test test test test test test test test test test test junk'
const phrase24 = 'abandon '.repeat(23) + 'art'
const a = mnemonicToAccount(phrase), b = mnemonicToAccount(phrase24)
const q = (s: string) => JSON.stringify(s)
const txs = [
  { nonce: 0, tip: 1000000n, max: 25000000n, gas: 21000n, value: 0n, data: '0x' as const },
  { nonce: 300, tip: 0n, max: 2n ** 40n, gas: 351234n, value: 10n ** 17n, data: `0x${'ab'.repeat(200)}` as const },
]
let o = `namespace aero

// Expected values come from viem and Node.js. Regenerate them with tools/wallet_vectors.ts.
const TEST_PHRASE: str = ${q(phrase)}

test "derives the same accounts as viem" {
    provide { Curve } {
        let key = derive_key(TEST_PHRASE)?
        assert hex(key) == ${q(toHex(a.getHdKey().privateKey!))}
        assert address_of_key(key)?.text() == ${q(a.address)}
        assert address_of_key(derive_key(${q(phrase24)})?)?.text() == ${q(b.address)}
    }
}

test "refuses phrases with a wrong word or checksum" {
    assert (try parse_mnemonic("test test test test test test test test test test test test")).is_err()
    assert (try parse_mnemonic("test test test")).is_err()
    assert (try parse_mnemonic("test test test test test test test test test test test zzzz")).is_err()
    assert parse_mnemonic("  TEST test\\ttest test test test test test test test test junk ")? == TEST_PHRASE
}

test "new phrases are valid and differ" {
    provide { std.sys.Random.Live } {
        let first = generate_mnemonic()?
        assert parse_mnemonic(first)? == first
        assert generate_mnemonic()? != first
    }
}

test "opens a wallet sealed by the TypeScript CLI" {
    let record = ${q(JSON.stringify({ version: 1, kind: 'mnemonic', address: a.address, sealed: sealSecret(phrase, 'correct horse') }))}
    assert open_wallet(record, "correct horse")? == TEST_PHRASE
    assert (try open_wallet(record, "wrong horse")).is_err()
}

test "opens a wallet it sealed itself" {
    provide { std.sys.Random.Live } {
        let record = seal_wallet(TEST_PHRASE, "pass phrase", ADDRESS_ZERO)?
        assert !record.contains("junk")
        assert open_wallet(record, "pass phrase")? == TEST_PHRASE
    }
}

test "signs the same transactions as viem" {
    provide { Curve } {
        let key = derive_key(TEST_PHRASE)?
        let to = Address.parse("0xcaf22ce31298cf2bf1d152862f80216478ad7c67")?
`
for (const t of txs) {
  const s = await a.signTransaction({ chainId: 31337, type: 'eip1559', nonce: t.nonce, maxPriorityFeePerGas: t.tip, maxFeePerGas: t.max, gas: t.gas, to: '0xcaf22ce31298cf2bf1d152862f80216478ad7c67', value: t.value, data: t.data })
  o += `        let t${t.nonce} = sign_fee_tx(FeeTx { chain_id: 31337, nonce: n_u(${t.nonce}), max_priority_fee: n_u(${t.tip}), max_fee: n_u(${t.max}), gas: n_u(${t.gas}), to, value: n_u(${t.value}), data: unhex(std.bytes.of_str(${q(t.data)}))? }, key)?
        assert hex(t${t.nonce}.0) == ${q(s)}
        assert hex(t${t.nonce}.1) == ${q(keccak256(s))}\n`
}
o += `    }
}

priv fn n_u(v: u64) -> uint.U256 { u(v) }
`
await Bun.write(process.argv[2]!, o)
