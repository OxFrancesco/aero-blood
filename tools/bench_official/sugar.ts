// The same calls through our TypeScript SDK. TS_PACKAGE=<BeeGreat>/packages/sugar RPC=... bun sugar.ts <op> ...
const { SugarClient } = await import(`${process.env.TS_PACKAGE}/src/client.ts`)
const [op, from, to, amount, repeats] = process.argv.slice(2) as string[]
const weth = '0x4200000000000000000000000000000000000006'
const client = new SugarClient(8453, { account: '0x1111111111111111111111111111111111111111', rpcUrl: process.env.RPC })
const token = (text: string): any => {
  if (text === 'ETH') return { chainId: 8453, chainName: 'Base', symbol: 'ETH', tokenAddress: 'ETH', wrappedTokenAddress: weth, decimals: 18, listed: true, emerging: false }
  const [symbol, tokenAddress, decimals] = text.split(':')
  return { chainId: 8453, chainName: 'Base', symbol, tokenAddress, decimals: Number(decimals), listed: true, emerging: false }
}
const quote = () => client.getQuote(token(from), token(to), BigInt(amount))
const build = (q: any) => client.swapFromQuote(q, 0.01)
const ready = op === 'encode' ? await quote() : undefined
const listed = async () => { const list = await client.getAllTokens(true); return { list, prices: await client.getPrices(list) } }
const run: any = ({ tokens: listed, quote, swap: async () => build(await quote()), encode: () => build(ready) } as any)[op!]

const ms: number[] = []
let last: any
// Every repeat starts without the client's cached lists, as the official SDK has none.
for (let i = 0; i < Number(repeats); i++) { if (op !== 'encode') await client.invalidate(); const t = performance.now(); last = await run(); ms.push(performance.now() - t) }
const id = (t: any) => (t.wrappedTokenAddress ? 'eth' : t.tokenAddress.toLowerCase())
const result = !last ? null
  : op === 'tokens' ? last.list.map((t: any) => ({ symbol: t.symbol, address: id(t), decimals: t.decimals, price: last.prices.find((p: any) => id(p.token) === id(t))?.price ?? 0 }))
  : op === 'quote' ? { out: String(last.amountOut), route: last.input.path.map((h: any) => ({ lp: h.pool.lp.toLowerCase(), from: (h.reversed ? h.pool.token1Address : h.pool.token0Address).toLowerCase(), to: (h.reversed ? h.pool.token0Address : h.pool.token1Address).toLowerCase(), type: h.pool.type })) }
  : { txs: last.map((t: any) => ({ to: t.to.toLowerCase(), data: t.data, value: String(t.value) })) }
console.log(JSON.stringify({ ms, errors: [], result }))
process.exit(0)
