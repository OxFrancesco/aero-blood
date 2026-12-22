// Prints src/walletconnect_crypto_tests.blood. Expected values come from the libraries the TypeScript
// CLI uses: @walletconnect/utils, @walletconnect/relay-auth and uqr. Run from BeeGreat/packages/sugar.
import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { renderUnicodeCompact } from 'uqr'
const here = createRequire(`${process.cwd()}/src/walletconnect.ts`)
const sign = createRequire(here.resolve('@walletconnect/sign-client'))
const utils = sign('@walletconnect/utils')
const core = createRequire(sign.resolve('@walletconnect/core'))
const auth = core('@walletconnect/relay-auth')
const { x25519 } = createRequire(sign.resolve('@walletconnect/utils'))('@noble/curves/ed25519')

const fill = (from: number) => Uint8Array.from({ length: 32 }, (_, i) => (from + i * 7) & 255)
const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex')
const q = (text: string) => JSON.stringify(text).replaceAll('$', '$$')
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

const dapp = hex(fill(3)), wallet = hex(fill(90))
const dappPublic = hex(x25519.getPublicKey(fill(3))), walletPublic = hex(x25519.getPublicKey(fill(90)))
const symKey = utils.deriveSymKey(dapp, walletPublic)
if (symKey !== utils.deriveSymKey(wallet, dappPublic)) throw new Error('key agreement differs')
const topic = utils.hashKey(symKey)
const iv = '000102030405060708090a0b'
const messages = ['{}', '{"id":1766448000000123,"jsonrpc":"2.0","result":true}', `{"name":"Wallet é 🦊","pad":"${'x'.repeat(700)}"}`]
const sealed = messages.map((message) => utils.encrypt({ type: 0, symKey, iv, message }))
const seed = fill(200)
const keys = auth.generateKeyPair(seed)
const session = hex(fill(17))
const jwt = await auth.signJWT(session, 'wss://relay.walletconnect.org', 86400, keys, 1766448000)
const uri = utils.formatUri({ protocol: 'wc', version: 2, topic, symKey, relay: { protocol: 'irn' }, expiryTimestamp: 1766448300 })
const codes = ['wc:a', 'x'.repeat(100), uri, `${uri}&methods=${'wc_sessionPropose,'.repeat(20)}`, 'y'.repeat(858)]

process.stdout.write(`namespace aero

// Expected values come from the libraries the TypeScript CLI uses. Regenerate them with
// tools/walletconnect_vectors.ts.

test "agrees on session keys and topics with @walletconnect/utils" {
    let dapp = bytes_32(${q(dapp)})?
    let wallet = bytes_32(${q(wallet)})?
    assert std.enc.hex_str(std.crypto.x25519_public(dapp)) == ${q(dappPublic)}
    assert std.enc.hex_str(std.crypto.x25519_public(wallet)) == ${q(walletPublic)}
    let key = session_key(dapp, bytes_32(${q(walletPublic)})?)?
    assert std.enc.hex_str(key) == ${q(symKey)}
    assert topic_of(key) == ${q(topic)}
}

test "seals and opens the envelopes of @walletconnect/utils" {
    let key = bytes_32(${q(symKey)})?
    let iv: [u8; 12] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]
${messages.map((message, i) => `    let plain${i} = ${q(message)}
    let sealed${i} = ${q(sealed[i]!)}
    assert seal_envelope(key, iv, plain${i})? == sealed${i}
    assert open_envelope(key, sealed${i})? == plain${i}`).join('\n')}
}

test "signs the relay login of @walletconnect/relay-auth" {
    let seed = bytes_32(${q(hex(seed))})?
    assert client_id(seed) == ${q(auth.encodeIss(keys.publicKey))}
    assert relay_login(seed, ${q(session)}, "wss://relay.walletconnect.org", 1766448000) == ${q(jwt)}
}

test "writes the pairing link of @walletconnect/utils" {
    assert pairing_uri(${q(topic)}, bytes_32(${q(symKey)})?, 1766448300) == ${q(uri)}
}

test "draws the same QR codes as uqr" {
${codes.map((code) => `    assert std.enc.hex_str(std.crypto.sha256(std.bytes.of_str(qr_text(${q(code)})?))) == ${q(sha(renderUnicodeCompact(code)))}`).join('\n')}
}
`)
