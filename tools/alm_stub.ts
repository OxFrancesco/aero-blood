// A local chain for testing the ALM with --execute. Nothing it receives leaves this machine: reads
// come from the recording proxy, and transactions only change the state below.
//   TS_PACKAGE=<BeeGreat>/packages/sugar bun tools/alm_stub.ts <port> [proxy url]
// POST /reset with a scenario starts over. GET /sent lists the transactions received.
import { createRequire } from 'node:module'

const from = process.env.TS_PACKAGE ?? `${import.meta.dir}/../../ref/BeeGreat-fix/packages/sugar`
const { decodeAbiParameters, encodeAbiParameters, keccak256, parseAbiParameters, parseTransaction, toFunctionSelector, toHex } = createRequire(`${from}/package.json`)('viem')
const [port, upstream = 'http://127.0.0.1:8599/8453'] = process.argv.slice(2)

// The wallet of the well-known test mnemonic stands in for the owner of a real position.
const WALLET = 'f39fd6e51aad88f6f4ce6ab8827279cfffb92266', OWNER = '13b3c8e2b5cdbd59e182822bd9df403f936d1be2'
const POOL = 'b5f0b4ae66c14f7efaa9aa1468e8fc536a3e288c'
const sel = (signature: string) => toFunctionSelector(`function ${signature}`).slice(2)
const word = (x: bigint | number) => BigInt.asUintN(256, BigInt(x)).toString(16).padStart(64, '0')
const pad = (address: string) => address.padStart(64, '0')

type Scenario = {
  tick?: number; twap?: number | null; staked?: boolean; earned?: string; gauge?: boolean
  simulate?: 'ok' | 'missing' | 'revert'; revertAt?: number; chainId?: number; symbol?: string
}
let scenario: Scenario = {}
let sent: Array<{ to: string; data: string; value: string; nonce: number }> = []
let receipts = new Map<string, object>()
let balances = new Map<string, bigint>()
let allowances = new Map<string, bigint>()
let position: { id: bigint; lower: number; upper: number; staked: boolean; liquidity: bigint; amount0: bigint; amount1: bigint; words: string[] } | undefined
let original: typeof position
let info: { token0: string; token1: string; gauge: string; emissions: string; nfpm: string } | undefined
const cache = new Map<string, string>()

async function forward(method: string, params: unknown[]): Promise<string> {
  const key = JSON.stringify([method, params])
  const known = cache.get(key)
  if (known !== undefined) return known
  const reply = await fetch(upstream, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const body = await reply.json() as { result?: string; error?: { message: string } }
  if (body.result === undefined) throw body.error ?? { code: -32000, message: 'upstream failed' }
  cache.set(key, body.result)
  return body.result
}
const callUpstream = (to: string, data: string) => forward('eth_call', [{ data: data.replaceAll(WALLET, OWNER), to }, 'latest'])

/** Sugar's record of the pool, with the gauge switched on when the scenario asks for it. */
function patchPools(hex: string): string {
  let at = hex.indexOf(pad(POOL))
  while (at >= 0 && (at - 2) % 64 !== 0) at = hex.indexOf(pad(POOL), at + 1)
  if (at < 0) return hex
  const field = (i: number) => hex.slice(at + i * 64 + 24, at + (i + 1) * 64)
  info = { token0: field(7), token1: field(10), gauge: field(13), emissions: field(20), nfpm: field(29) }
  return scenario.gauge ? hex.slice(0, at + 15 * 64) + word(1) + hex.slice(at + 16 * 64) : hex
}

async function loadPosition(to: string, data: string) {
  if (original) return
  const hex = (await callUpstream(to, data)).slice(2)
  const count = Number(BigInt(`0x${hex.slice(64, 128)}`))
  for (let i = 0; i < count; i++) {
    const words = Array.from({ length: 18 }, (_, k) => hex.slice(128 + (i * 18 + k) * 64, 128 + (i * 18 + k + 1) * 64))
    const big = (k: number) => BigInt(`0x${words[k]}`)
    if (words[1] !== pad(POOL) || big(2) === 0n) continue
    original = { id: big(0), lower: Number(BigInt.asIntN(24, big(11))), upper: Number(BigInt.asIntN(24, big(12))), staked: false, liquidity: big(2), amount0: big(4), amount1: big(5), words }
  }
  if (!original) throw { code: -32000, message: 'the recorded wallet has no position in the pool' }
  position = { ...original, staked: scenario.staked ?? false }
}

function encodePositions(staked: boolean): string {
  const p = position
  if (!p || p.staked !== staked) return `0x${word(32)}${word(0)}`
  const words = [...p.words]
  words[0] = word(p.id); words[2] = word(p.liquidity); words[3] = word(staked ? p.liquidity : 0)
  words[4] = word(staked ? 0 : p.amount0); words[5] = word(staked ? 0 : p.amount1); words[6] = word(staked ? p.amount0 : 0); words[7] = word(staked ? p.amount1 : 0)
  words[10] = word(staked ? BigInt(scenario.earned ?? '0') : 0); words[11] = word(p.lower); words[12] = word(p.upper)
  return `0x${word(32)}${word(1)}${words.join('')}`
}

const S = {
  all: sel('all(uint256,uint256,uint256)'), positions: sel('positions(uint256,uint256,address)'), unstaked: sel('positionsUnstakedConcentrated(uint256,uint256,address)'),
  balanceOf: sel('balanceOf(address)'), allowance: sel('allowance(address,address)'), allowance3: sel('allowance(address,address,address)'), ownerOf: sel('ownerOf(uint256)'),
  slot0: sel('slot0()'), observe: sel('observe(uint32[])'), approve: sel('approve(address,uint256)'), multicall: sel('multicall(bytes[])'), withdraw: sel('withdraw(uint256)'), deposit: sel('deposit(uint256)'), reward: sel('getReward(uint256)'),
  mint: sel('mint((address,address,int24,int24,int24,uint256,uint256,uint256,uint256,address,uint256,uint160))'), increase: sel('increaseLiquidity((uint256,uint256,uint256,uint256,uint256,uint256))'), tokens: sel('tokens(uint256,uint256,address,address[])'),
}

async function call(to: string, data: string): Promise<string> {
  const target = to.slice(2).toLowerCase(), id = data.slice(2, 10), mine = data.includes(WALLET)
  if (id === S.all) return patchPools(await callUpstream(to, data))
  if (id === S.unstaked || (id === S.positions && mine)) {
    await loadPosition(to, `0x${S.unstaked}${word(200)}${word(0)}${pad(WALLET)}`)
    // Sugar finds staked positions through the pool, so only the page that covers it has them.
    if (id === S.unstaked) return encodePositions(false)
    const limit = Number(BigInt(`0x${data.slice(10, 74)}`)), offset = Number(BigInt(`0x${data.slice(74, 138)}`))
    const pools = patchPools(await callUpstream(to, `0x${S.all}${word(limit)}${word(offset)}${word(0)}`))
    return pools.includes(pad(POOL)) ? encodePositions(true) : `0x${word(32)}${word(0)}`
  }
  if (id === S.balanceOf && mine) return `0x${word(target === info?.nfpm ? (position && !position.staked ? 1 : 0) : balances.get(target) ?? 0n)}`
  if (id === S.allowance && mine) return `0x${word(allowances.get(`${target}:${data.slice(98, 138)}`) ?? 0n)}`
  if (id === S.allowance3) return `0x${word(0)}${word(0)}${word(0)}`
  if (id === S.ownerOf) return `0x${pad(WALLET)}`
  if (id === S.slot0 && scenario.tick !== undefined) { const real = await callUpstream(to, data); return `${real.slice(0, 66)}${word(scenario.tick)}${real.slice(130)}` }
  if (id === S.observe) {
    if (scenario.twap === null) throw { code: 3, message: 'execution reverted: OLD', data: '0x' }
    const seconds = BigInt(`0x${data.slice(138, 202)}`)
    const average = scenario.twap ?? scenario.tick
    return `0x${word(64)}${word(160)}${word(2)}${word(0)}${word(BigInt(average!) * seconds)}${word(2)}${word(0)}${word(0)}`
  }
  if (id === S.tokens && scenario.symbol) return (await callUpstream(to, data)).replaceAll(`${word(4)}${'57455448'.padEnd(64, '0')}`, `${word(4)}${scenario.symbol.padEnd(64, '0')}`)
  return callUpstream(to, data)
}

const add = (token: string, amount: bigint) => {
  const next = (balances.get(token) ?? 0n) + amount
  if (next < 0n) throw { code: -32000, message: `stub: ${token} balance would be negative` }
  balances.set(token, next)
}

/** Applies one transaction to the state and returns its logs. */
function apply(to: string, data: string): object[] {
  const target = to.slice(2).toLowerCase(), id = data.slice(2, 10), args = data.slice(10), big = (k: number) => BigInt(`0x${args.slice(k * 64, (k + 1) * 64)}`)
  if (!info || !position && id !== S.mint && id !== S.approve && target === info.nfpm) throw { code: -32000, message: 'stub: no position' }
  if (target === info.gauge) {
    if (id === S.reward) { add(info.emissions, BigInt(scenario.earned ?? '0')); scenario.earned = '0' }
    else if (id === S.withdraw) position!.staked = false
    else if (id === S.deposit) position!.staked = true
    else throw { code: -32000, message: `stub: unknown gauge call ${id}` }
  } else if (target === info.nfpm) {
    if (id === S.multicall) { add(info.token0, position!.amount0); add(info.token1, position!.amount1); position = undefined }
    else if (id === S.mint) {
      const signed = (k: number) => Number(BigInt.asIntN(24, big(k)))
      add(info.token0, -big(5)); add(info.token1, -big(6))
      position = { ...original!, id: original!.id + 1n, lower: signed(3), upper: signed(4), staked: false, amount0: big(5), amount1: big(6) }
      return [{ address: to, data: '0x', topics: [keccak256(toHex('Transfer(address,address,uint256)')), `0x${word(0)}`, `0x${pad(WALLET)}`, `0x${word(position.id)}`] }]
    } else if (id === S.increase) { add(info.token0, -big(1)); add(info.token1, -big(2)); position!.amount0 += big(1); position!.amount1 += big(2) }
    else if (id !== S.approve) throw { code: -32000, message: `stub: unknown NFPM call ${id}` }
  } else if (id === S.approve) allowances.set(`${target}:${args.slice(24, 64)}`, big(1))
  else if (id === sel('approve(address,address,uint160,uint48)')) { /* Permit2 keeps asking, which is fine here. */ }
  else {
    // The router: every swap delivers exactly its minimum.
    const [commands, inputs] = decodeAbiParameters(parseAbiParameters('bytes, bytes[]'), `0x${args}`) as [string, string[]]
    const first = decodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), inputs[0] as `0x${string}`) as [string, bigint, bigint, string, boolean]
    const last = decodeAbiParameters(parseAbiParameters('address, uint256, uint256, bytes, bool'), inputs[inputs.length - 1] as `0x${string}`) as typeof first
    if (commands.length < 4) throw { code: -32000, message: 'stub: empty route' }
    add(first[3].slice(2, 42).toLowerCase(), -first[1])
    add(last[3].slice(-40).toLowerCase(), last[2])
  }
  return []
}

async function answer(method: string, params: any[]): Promise<unknown> {
  switch (method) {
    case 'eth_chainId': return toHex(scenario.chainId ?? 8453)
    case 'eth_call': return call(params[0].to, params[0].data)
    case 'eth_getBalance': return toHex(10n ** 18n)
    case 'eth_getTransactionCount': return toHex(sent.length)
    case 'eth_maxPriorityFeePerGas': return '0xf4240'
    case 'eth_estimateGas': return '0x493e0'
    case 'eth_blockNumber': return '0x64'
    case 'eth_getBlockByNumber': return { number: '0x64', hash: `0x${word(100)}`, baseFeePerGas: '0x989680', gasLimit: '0x1c9c380', gasUsed: '0x0', timestamp: '0x0', transactions: [], difficulty: '0x0', size: '0x0', totalDifficulty: '0x0' }
    case 'eth_getTransactionReceipt': return receipts.get(params[0].toLowerCase()) ?? null
    case 'eth_getTransactionByHash': return null
    case 'eth_simulateV1': {
      if (scenario.simulate === 'missing') throw { code: -32601, message: 'the method eth_simulateV1 does not exist/is not available' }
      const calls = params[0].blockStateCalls[0].calls as object[]
      return [{ number: '0x65', hash: `0x${word(101)}`, gasLimit: '0x1c9c380', gasUsed: '0x0', baseFeePerGas: '0x0', timestamp: '0x0', transactions: [], size: '0x0', difficulty: '0x0',
        calls: calls.map((_, i) => scenario.simulate === 'revert' && i === 0 ? { status: '0x0', returnData: '0x', gasUsed: '0x5208', logs: [], error: { code: -32000, message: 'execution reverted' } } : { status: '0x1', returnData: '0x', gasUsed: '0x5208', logs: [] }) }]
    }
    case 'eth_sendRawTransaction': {
      const tx = parseTransaction(params[0]), hash = keccak256(params[0]), reverted = scenario.revertAt === sent.length
      sent.push({ to: tx.to, data: tx.data ?? '0x', value: String(tx.value ?? 0n), nonce: tx.nonce ?? 0 })
      const logs = reverted ? [] : apply(tx.to, tx.data ?? '0x')
      receipts.set(hash, { transactionHash: hash, transactionIndex: '0x0', blockHash: `0x${word(100)}`, blockNumber: '0x64', from: `0x${WALLET}`, to: tx.to, cumulativeGasUsed: '0x5208', gasUsed: '0x5208', contractAddress: null, logsBloom: '0x', status: reverted ? '0x0' : '0x1', effectiveGasPrice: '0x1', type: '0x2',
        logs: logs.map((log, i) => ({ ...log, blockHash: `0x${word(100)}`, blockNumber: '0x64', transactionHash: hash, transactionIndex: '0x0', logIndex: toHex(i), removed: false })) })
      return hash
    }
  }
  throw { code: -32601, message: `stub: ${method} is not implemented` }
}

Bun.serve({
  port: Number(port), hostname: '127.0.0.1', idleTimeout: 60, maxRequestBodySize: 64 << 20,
  async fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/sent') return Response.json({ sent, balances: Object.fromEntries([...balances].map(([k, v]) => [k, String(v)])), position: position && { id: String(position.id), lower: position.lower, upper: position.upper, staked: position.staked } })
    if (path === '/reset') {
      scenario = await request.json() as Scenario
      sent = []; receipts = new Map(); balances = new Map(); allowances = new Map()
      position = original && { ...original, staked: scenario.staked ?? false }
      return new Response('ok')
    }
    const body = await request.json() as { id: number; method: string; params?: any[] }
    try { return Response.json({ jsonrpc: '2.0', id: body.id, result: await answer(body.method, body.params ?? []) }) }
    catch (e: any) { return Response.json({ jsonrpc: '2.0', id: body.id, error: { code: e.code ?? -32000, message: String(e.message ?? e), data: e.data } }) }
  },
})
console.log(`stub chain on ${port}`)
