// Calls the SDK methods the CLI doesn't reach, as src/sdk_calls.blood does, and prints one line
// per call. Diff the two outputs. Nothing is signed or sent.
//   TS_PACKAGE=/path/to/BeeGreat/packages/sugar bun tools/sdk_calls.ts
const root = process.env.TS_PACKAGE
if (!root) throw new Error('Set TS_PACKAGE')
const { SugarClient } = await import(`${root}/src/client.ts`)
const { Superswap } = await import(`${root}/src/superswap.ts`)

const who = '0x1111111111111111111111111111111111111111'
const message = (cause: any) => String(cause?.message ?? cause)
const txs = (list: any[]) => `[${list.map((t) => `${t.from} ${t.to} ${t.data} ${t.value}`).join(' | ')}]`
const show = async (name: string, run: () => Promise<string>) => {
  try { console.log(`${name}: ${await run()}`) } catch (cause) { console.log(`${name}: error ${message(cause)}`) }
}
const showTxs = (name: string, run: () => Promise<any>) => show(name, async () => {
  const made = await run()
  return txs(Array.isArray(made) ? made : made ? [made] : [])
})
const need = (token: any, name: string) => { if (!token) throw new Error(`no token ${name}`); return token }

const c = new SugarClient(8453, { account: who })
const id = 70_000n, one = 10n ** 18n, week = 604_800
const poolId = '0xb2cc224c1c9feE385f8ad6a55b4d94E92359DC59', basicId = '0x6cDcb1C4A4D1C3C6d054b27AC5B77e89eAFb971d'
await show('contracts', async () => { const x = await c.getVeNftContracts(); return `${x.voter} ${x.votingEscrow} ${x.governanceToken} ${x.rewardsDistributor}` })
for (const n of [70_000n, 1n, 999_999_999n]) {
  await show(`ve ${n}`, async () => {
    const v: any = await c.getVeNft(n)
    if (!v) return 'none'
    return `${v.owner} ${v.lockedAmount} ${v.votingPower} ${v.governancePower} ${v.claimableRebase} ${v.expiresAt} ${v.votedAt} ${v.permanent} ${v.delegateId} ${v.managedId} [${v.votes.map((x: any) => `${x.pool}=${x.weight}`).join(',')}]`
  })
}
await showTxs('create', () => c.createVeNft(one, week * 52))
await showTxs('create short', () => c.createVeNft(one, 100))
await showTxs('create zero', () => c.createVeNft(0n, week))
await showTxs('increase', () => c.increaseVeNftAmount(id, one))
await showTxs('extend', () => c.extendVeNftLock(id, week * 208))
await showTxs('withdraw', () => c.withdrawVeNft(id))
await showTxs('merge', () => c.mergeVeNfts(id, 70_001n))
await showTxs('merge same', () => c.mergeVeNfts(id, id))
await showTxs('split', () => c.splitVeNft(id, one))
await showTxs('permanent', () => c.setVeNftPermanent(id, true))
await showTxs('unpermanent', () => c.setVeNftPermanent(id, false))
await showTxs('delegate', () => c.delegateVeNft(id, 5n))
await showTxs('vote', () => c.voteVeNft(id, [{ pool: poolId, weight: 60n }, { pool: basicId, weight: 40n }]))
await showTxs('vote none', () => c.voteVeNft(id, []))
await showTxs('vote twice', () => c.voteVeNft(id, [{ pool: poolId, weight: 60n }, { pool: poolId, weight: 40n }]))
await showTxs('reset', () => c.resetVeNftVotes(id))
await showTxs('poke', () => c.pokeVeNftVotes(id))
await showTxs('managed in', () => c.depositVeNftIntoManaged(id, 10_298n))
await showTxs('managed out', () => c.withdrawVeNftFromManaged(id))
await show('rebase', async () => String(await c.getVeNftRebase(id)))
await showTxs('claim rebase', () => c.claimVeNftRebase(id))
await showTxs('claim rebases', () => c.claimVeNftRebases([id, 1n]))
await showTxs('claim rewards of pool', () => c.claimVeNftRewards(id, poolId))
const usdc = need(await c.getToken('0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'), 'USDC')
const weth = need(await c.getToken('0x4200000000000000000000000000000000000006'), 'WETH')
const eth = need(await c.getToken('ETH'), 'ETH')
for (const at of [poolId, basicId]) {
  const pool = await c.getPoolByAddress(at)
  if (!pool) { console.log(`pool ${at}: none`); continue }
  await show(`reward contracts ${pool.symbol}`, async () => { const x = await c.getPoolRewardContracts(pool); return `${x.gauge} ${x.feeVotingReward} ${x.incentiveVotingReward}` })
  await showTxs(`incentivize ${pool.symbol}`, () => c.incentivizePool(pool, usdc, 5_000_000n))
  await showTxs(`incentivize native ${pool.symbol}`, () => c.incentivizePool(pool, eth, one))
}
const router = c.settings.swapperContractAddress
await show('allowance', async () => String(await c.checkTokenAllowance(usdc, router)))
await showTxs('allow', () => c.setTokenAllowance(usdc, router, 77n))
await showTxs('revoke', () => c.revokeTokenAllowance(usdc, router))
await showTxs('revoke permit2', () => c.revokePermit2Allowance(usdc))
const quotes: any[] = []
for (const amount of [1_000_000n, 2_500_000n]) { const q = await c.getQuote(usdc, weth, amount); if (q) quotes.push(q) }
await showTxs('basket', () => c.swapBasketFromQuotes(quotes, 0.01))

const op = new SugarClient(10, { account: who })
const swaps = new Superswap({ account: who })
const domain = await swaps.getDomain(1135)
console.log(`domain: ${domain}`)
await show('bridge fee', async () => String(await op.getBridgeFee(domain)))
await show('xchain fee', async () => String(await op.getXchainFee(domain)))
await show('remote account', () => op.getRemoteInterchainAccount(domain))
await show('hook', () => op.getIcaHook())
const held = await op.getBridgeToken()
await showTxs('bridge', () => op.bridge(held, 3_000_000n, domain))
const away = new SugarClient(1135)
const there = await away.getBridgeToken()
const superswap = async (from: string, to: string, amount: bigint) => {
  const a = need(await op.getToken(from), from), b = need(await away.getToken(to), to)
  const q = await swaps.getQuote(a, b, amount)
  if (!q) return 'no quote'
  const r = await swaps.swapFromQuote(q, 0.01, `0x${'07'.repeat(32)}`)
  return `out ${q.amountOut} bridged ${q.bridgedAmount} relay ${r.needsRelay ?? r.swapData !== undefined} ${txs(r.transactions)}`
}
await show('superswap bridge', () => superswap(held.tokenAddress, there.tokenAddress, 3_000_000n))
await show('superswap in', () => superswap('ETH', there.tokenAddress, 10_000_000_000_000_000n))
await show('superswap out', () => superswap(held.tokenAddress, 'ETH', 3_000_000n))
await show('superswap both', () => superswap('ETH', 'ETH', 10_000_000_000_000_000n))
process.exit(0)
