// Calls the official SDK (@dromos-labs/sdk.js) and prints one JSON object: a time per call, and the last result.
//   RPC=http://... node official.mjs tokens - - - <repeats>
//   RPC=http://... node official.mjs quote|swap|encode|vetted|count <from> <to> <amount> <repeats>
// `vetted` quotes only the routes our SDKs would check, with the official SDK's exported parts and its
// default batches, so that both do the same work. `count` prints how many pools and routes there are.
// A token is symbol:address:decimals, or ETH for the native currency.
import * as parts from '@dromos-labs/sdk.js/primitives'
import { readContract, readContracts } from '@wagmi/core'
import { base, getDefaultConfig, getListedTokens, getQuoteForSwap, swap } from '@dromos-labs/sdk.js'

const [op, from, to, amount, repeats] = process.argv.slice(2)
const account = '0x1111111111111111111111111111111111111111'
const weth = '0x4200000000000000000000000000000000000006'
const token = (text) => {
  if (text === 'ETH') return { chainId: 8453, symbol: 'ETH', name: 'Ether', address: 'eth', wrappedAddress: weth, decimals: 18, listed: true, price: 0n, balance: 0n, balanceValue: 0n }
  const [symbol, address, decimals] = text.split(':')
  return { chainId: 8453, symbol, address: address.toLowerCase(), decimals: Number(decimals), listed: true, price: 0n, balance: 0n, balanceValue: 0n }
}
const config = getDefaultConfig({ chains: [{ chain: base, rpcUrl: process.env.RPC }] })
const errors = []
config.sugarConfig.onError = (e) => errors.push(String(e?.message ?? e).slice(0, 200))
const quote = () => getQuoteForSwap({ config, fromToken: token(from), toToken: token(to), amountIn: BigInt(amount) })
const sugar = config.sugarConfig
const chain = sugar.chains[0]
const readPools = async () => {
  const count = Number(await readContract(config, parts.getPoolsCountParams({ config: sugar, chainId: 8453 }))) + 10
  const limit = Math.max(10, Math.min(Math.floor(count / 90), 300))
  return [...await parts.paginate({ limit, upperBound: count, fetchData: (size, offset) => readContract(config, parts.getPoolsForSwapParams({ config: sugar, chainId: 8453, offset, count: size })) })]
}
const routesOf = (pools, onlyVetted) => {
  const [a, b] = [token(from), token(to)]
  const known = new Set([...chain.CONNECTOR_TOKENS, a.wrappedAddress ?? a.address, b.wrappedAddress ?? b.address].map((x) => x.toLowerCase()))
  const usable = onlyVetted ? pools.filter((p) => known.has(p.token0.toLowerCase()) && known.has(p.token1.toLowerCase())) : pools
  return parts.getPaths({ config: sugar, chainId: 8453, pools: usable, fromToken: a, toToken: b, mustExcludeTokens: parts.getQuoteForSwapVars(sugar, a, b).mustExcludeTokens })
}
const vetted = async () => {
  const paths = routesOf(await readPools(), true)
  const groups = Array.from({ length: Math.ceil(paths.length / 50) }, (_, i) => paths.slice(i * 50, i * 50 + 50))
  const answers = Array(groups.length)
  let started = 0
  const lane = async () => {
    while (started < groups.length) {
      const i = started++
      answers[i] = await readContracts(config, { contracts: groups[i].map((p) => parts.getSwapQuoteParams({ config: sugar, chainId: 8453, path: p.nodes, amountIn: BigInt(amount) })) })
    }
  }
  await Promise.all(Array.from({ length: 10 }, lane))
  const quotes = answers.flat().map((r, i) => (r.result?.[0] ? { path: paths[i], amount: BigInt(amount), amountOut: r.result[0], fromToken: token(from), toToken: token(to), priceImpact: 0n, spenderAddress: chain.UNIVERSAL_ROUTER_ADDRESS } : null)).filter(Boolean)
  return parts.getBestQuote([quotes])
}
const count = async () => { const pools = await readPools(); return { pools: pools.length, routes: routesOf(pools, false).length, vetted: routesOf(pools, true).length } }
const build = (q) => swap({ config, quote: q, slippage: 0.01, unsignedTransactionOnly: true, account })
const ready = op === 'encode' ? await quote() : undefined
const run = { tokens: () => getListedTokens({ config }), quote, swap: async () => build(await quote()), encode: () => build(ready), vetted, count }[op]

const ms = []
let last
for (let i = 0; i < Number(repeats); i++) { const t = performance.now(); last = await run(); ms.push(performance.now() - t) }
const result = !last ? null
  : op === 'tokens' ? last.map((t) => ({ symbol: t.symbol, address: t.address, decimals: t.decimals, price: Number(t.price) / 1e18 }))
  : op === 'count' ? last
  : op === 'quote' || op === 'vetted' ? { out: String(last.amountOut), route: last.path.nodes.map((n) => ({ lp: n.lp.toLowerCase(), from: n.from.toLowerCase(), to: n.to.toLowerCase(), type: Number(n.type) })) }
  : { txs: [{ to: last.to.toLowerCase(), data: last.data, value: String(last.value) }] }
console.log(JSON.stringify({ ms, errors, result }))
process.exit(0)
