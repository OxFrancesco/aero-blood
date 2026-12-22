// Writes src/alm_vector_tests.blood with values computed by the TypeScript ALM.
//   TS_PACKAGE=<BeeGreat>/packages/sugar bun tools/alm_vectors.ts > src/alm_vector_tests.blood
// Thousands of random inputs come from the same generator in both languages. Only a digest of the
// answers is stored for them.
const from = process.env.TS_PACKAGE ?? `${import.meta.dir}/../../ref/BeeGreat-fix/packages/sugar`
const { decideRange, ALM_STRATEGIES } = await import(`${from}/src/alm/strategy`)
const { parseAlmConfig, strategySettingsFor } = await import(`${from}/src/alm/config`)
const { averageTick, checkTwapGate, pushTickSample } = await import(`${from}/src/alm/chain`)
const { checkRebalanceGate, loadAlmState, recordRebalance } = await import(`${from}/src/alm/state`)
const { planRangeSwap, token0ValueShare } = await import(`${from}/src/alm/rebalance`)
const { compoundNotification, errorNotification, rebalanceNotification } = await import(`${from}/src/alm/notify`)
const { createHash } = await import('node:crypto')
const { writeFileSync } = await import('node:fs')

// Park-Miller: every product stays exact in a double.
let seed = 1
const draw = (below: number) => { seed = seed * 48271 % 2147483647; return seed % below }
const digest = (lines: string[]) => createHash('sha256').update(lines.join('\n')).digest('hex')
const attempt = (run: () => string) => { try { return run() } catch (e) { return `error ${(e as Error).message}` } }
const q = (s: string) => JSON.stringify(s).replaceAll('$', '$$$$').replace(/(?<!\\)\\u([0-9a-f]{4})/g, '\\u{$1}')
const out: string[] = ['namespace aero', '', '// Written by tools/alm_vectors.ts from the TypeScript ALM. Do not edit.', '']

const SPACINGS = [1, 10, 50, 100, 200, 2000]
const show = (d: any) => d.action === 'hold' ? `hold ${d.reason}` : `${d.tickLower} ${d.tickUpper} ${d.reason}`
out.push('test "strategies decide as the TypeScript ALM does" {')
ALM_STRATEGIES.forEach((strategy: string, index: number) => {
  seed = 100 + index
  const lines: string[] = []
  for (let i = 0; i < 3000; i++) {
    const spacing = SPACINGS[draw(6)]
    const widthTicks = spacing * (1 + draw(60)) + (draw(40) === 0 ? 1 : 0)
    const tickNeighborhood = draw(3) === 0 ? draw(widthTicks) : 0
    const expandStepTicks = spacing * (1 + draw(8))
    const maxWidthTicks = widthTicks * (1 + draw(4)) - (draw(40) === 0 ? spacing * 2 : 0)
    const center = Math.floor((draw(12) === 0 ? (draw(2) === 0 ? 880_000 : -880_000) : draw(400_001) - 200_000) / spacing) * spacing
    const span = spacing * (1 + draw(60))
    const tick = Math.max(-887_272, Math.min(887_272, center + (draw(4) === 0 ? spacing * (draw(9) - 4) : draw(span * 6 + 1) - span * 3)))
    lines.push(attempt(() => show(decideRange({ tick, tickSpacing: spacing, tickLower: center, tickUpper: center + span }, { strategy, widthTicks, tickNeighborhood, expandStepTicks, maxWidthTicks }))))
  }
  out.push(`    assert strategy_digest(${100 + index}, "${strategy}")? == "${digest(lines)}"`)
})
out.push('}', '')

seed = 200
const settings: string[] = []
for (let i = 0; i < 2000; i++) {
  const spacing = SPACINGS[draw(6)], strategy = ALM_STRATEGIES[draw(5)], current = spacing * (1 + draw(90))
  const some = (x: number) => draw(3) === 0 ? x : undefined
  const widthTicks = some(spacing * (1 + draw(50))), tickNeighborhood = some(draw(30)), expandStepTicks = some(spacing * 3), maxWidthTicks = some(spacing * 200)
  const s = strategySettingsFor({ strategy, widthTicks, tickNeighborhood, expandStepTicks, maxWidthTicks } as any, spacing, current)
  settings.push(`${s.widthTicks} ${s.tickNeighborhood} ${s.expandStepTicks} ${s.maxWidthTicks}`)
}
out.push('test "strategy settings fall back as the TypeScript ALM does" {', `    assert settings_digest(200) == "${digest(settings)}"`, '}', '')

seed = 300
const averages: string[] = []
const history = { samples: [] as Array<{ at: number; tick: number }> }
let at = 1_700_000_000_000
for (let i = 0; i < 4000; i++) {
  const window = 1000 * (1 + draw(300))
  at += draw(50) === 0 ? 400_000 : draw(20) === 0 ? 0 : draw(40_000)
  if (draw(200) === 0) at -= 90_000
  const tick = draw(1_774_545) - 887_272
  pushTickSample(history, tick, at, window * 2)
  const average = averageTick(history, window, at, 60_000)
  const gate = checkTwapGate(tick, average, 300_000)
  averages.push(`${history.samples.length} ${average ?? 'none'} ${gate.allowed ? 'ok' : gate.reason}`)
}
out.push('test "local averages match the TypeScript ALM" {', `    assert average_digest(300) == "${digest(averages)}"`, '}', '')

seed = 400
const gates: string[] = []
let state: any = {}
let now = 1_700_000_000_000
for (let i = 0; i < 3000; i++) {
  now += draw(7_200_000)
  const cooldown = draw(4000), cap = 1 + draw(6)
  const gate = checkRebalanceGate(state.k, now, cooldown, cap)
  gates.push(gate.allowed ? 'ok' : gate.reason)
  if (gate.allowed || draw(9) === 0) state = recordRebalance(state, 'k', now)
}
out.push('test "cooldowns and daily limits match the TypeScript ALM" {', `    assert gate_digest(400) == "${digest(gates)}"`, '}', '')

seed = 500
const f = (x: number) => { const s = String(x); return /[.e]/.test(s) ? s.replace('e+', 'e') : `${s}.0` }
out.push('test "swap sizes match the TypeScript ALM" {')
for (let i = 0; i < 60; i++) {
  const lower = draw(200_001) - 100_000, upper = lower + 1 + draw(20_000), tick = lower - 500 + draw(upper - lower + 1000)
  const price = 1.0001 ** tick, amount0 = draw(10) === 0 ? 0 : draw(1_000_000) / 997, amount1 = draw(10) === 0 ? 0 : draw(1_000_000) / 997 * price
  const share = token0ValueShare(tick, lower, upper), swap = planRangeSwap({ tick, tickLower: lower, tickUpper: upper, price, amount0Decimal: amount0, amount1Decimal: amount1 })
  const amount = swap.direction === 'none' ? 0 : swap.direction === '0->1' ? swap.amountDecimal : -swap.amountDecimal
  out.push(`    check_swap(${tick}, ${lower}, ${upper}, ${f(price)}, ${f(amount0)}, ${f(amount1)}, ${f(share)}, ${f(amount)})?`)
}
out.push('}', '')

const P = '0x1000000000000000000000000000000000000001', R = '0xcaf22ce31298cf2bf1d152862f80216478ad7c67'
const one = (extra: object) => ({ version: 1, positions: [{ pool: P, ...extra }] })
const cases: unknown[] = [
  {}, [], 5, null, { version: 2, positions: [] }, { version: '1', positions: [] }, { version: 1 }, { version: 1, positions: {} }, { version: 1, positions: [] }, { version: 1, positions: [5] },
  { version: 1, positions: [{}] }, { version: 1, positions: [{ pool: 5 }] }, one({ positionId: 5 }), one({ positionId: '0' }), one({ positionId: '1.5' }), one({ positionId: '9007199254740993123' }),
  one({ strategy: 'yolo' }), one({ strategy: null }), one({ strategy: 'lazy-ascending' }), one({ widthTicks: 1.5 }), one({ widthTicks: 'a' }), one({ widthTicks: null }), one({ widthTicks: 1e30 }), one({ widthTicks: 2000, tickNeighborhood: 5, expandStepTicks: 200, maxWidthTicks: 9000 }),
  one({ slippage: 'a' }), one({ slippage: 0.9 }), one({ slippage: 0 }), one({ slippage: 0.5 }), one({ swapSlippage: -1 }), one({ compound: 1 }), one({ compound: false }), one({ cooldownMinutes: -1 }), one({ cooldownMinutes: 2880.5 }), one({ maxRebalancesPerDay: 0 }), one({ twapSeconds: 0 }), one({ twapSeconds: 2.5 }), one({ maxTwapDeviationTicks: 0 }),
  one({ minCompoundEmissionsDecimal: -0.1 }), one({ minCompoundEmissionsDecimal: 0 }), one({ unknown: 1 }), { ...one({}), chain: 1.5, telegram: 3 }, { ...one({}), chain: '8453' }, { ...one({}), chain: 1 }, { ...one({}), chain: -1 }, { ...one({}), chain: 10 },
  { ...one({}), pollSeconds: 0.5 }, { ...one({}), pollSeconds: 0 }, { ...one({}), pollSeconds: 1 }, { ...one({}), pollSeconds: '5' }, { ...one({}), telegram: true }, { ...one({}), telegram: 'yes' },
  { ...one({}), safe: 5 }, { ...one({}), safe: {} }, { ...one({}), safe: { address: P } }, { ...one({}), safe: { address: P, rolesModifier: R } }, { ...one({}), safe: { address: P, rolesModifier: 'x' } }, { ...one({}), safe: { address: P, rolesModifier: R, roleKey: 4 } }, { ...one({}), safe: { address: P, rolesModifier: R, roleKey: 'k' } },
  { version: 1, positions: [{ pool: 'nope' }] }, { version: 1, positions: [{ pool: P }, { pool: P }] }, { version: 1, positions: [{ pool: P }, { pool: R, twapSeconds: 2.5 }] }, { version: 1, positions: [{ pool: R.toUpperCase().replace('0X', '0x') }, { pool: P }] },
]
const summary = (raw: any) => {
  const c = parseAlmConfig(raw)
  const list = c.positions.map((p: any) => [p.pool, p.positionId ?? '-', p.strategy ?? 'original', p.widthTicks ?? '-', p.tickNeighborhood ?? '-', p.expandStepTicks ?? '-', p.maxWidthTicks ?? '-', p.cooldownMinutes, p.maxRebalancesPerDay, p.slippage, p.swapSlippage, p.twapSeconds, p.maxTwapDeviationTicks, p.compound, p.minCompoundEmissionsDecimal].join(' '))
  return [`${c.chain} ${c.pollSeconds} ${c.telegram} ${c.safe ? `${c.safe.address} ${c.safe.rolesModifier} ${c.safe.roleKey}` : '-'}`, ...list].join('|')
}
out.push('test "configs are read and refused as in the TypeScript ALM" {')
for (const c of cases) out.push(`    assert config_summary(${q(JSON.stringify(c))}) == ${q(attempt(() => summary(c)))}`)
out.push('}', '')

const id = '00000000-0000-4000-8000-000000000001'
const cycle = (extra: object = {}) => ({ id, kind: 'rebalance', chain: 8453, wallet: R, pool: P, positionId: '42', tickLower: -100, tickUpper: 100, startedAt: 5, balances: { token0: '1', token1: '340282366920938463463374607431768211456' }, phases: [{ name: 'withdraw', executionId: id }], status: { kind: 'active' }, ...extra })
const good = {
  [`8453:${R}:${P}`]: { rebalances: [1, 1700000000000], configuredPositionId: '42', managedPositionId: '43', lastRebalanceAt: 1700000000000, lastCompoundAt: 7, cycle: { ...cycle(), wallet: '0xcAF22ce31298CF2BF1D152862F80216478ad7c67', status: { kind: 'resolved', note: 'moved "by hand"' } } },
  [`8453:${P}`]: { rebalances: [] },
}
const bad: unknown[] = [[], 5, { k: {} }, { k: { rebalances: ['bad'] } }, { k: { rebalances: [1.5] } }, { k: { rebalances: [-1] } }, { k: { rebalances: [], managedPositionId: null } }, { k: { rebalances: [], lastCompoundAt: -4 } }, { k: { rebalances: [], cycle: {} } },
  ...[{ id: 'zz' }, { kind: 'x' }, { wallet: '0x1' }, { positionId: 'x' }, { tickLower: 1.5 }, { balances: { a: 1 } }, { phases: [{ name: 'w', executionId: 'x' }] }, { status: { kind: 'resolved', note: '' } }, { status: { kind: 'done' } }].map((x) => ({ k: { rebalances: [], cycle: cycle(x) } }))]
const file = `/tmp/aero-alm-vector-${process.pid}.json`
const loads = (x: unknown) => { writeFileSync(file, JSON.stringify(x)); return loadAlmState(file) }
if (!Bun.deepEquals(loads(good), good)) throw new Error('the TypeScript ALM reads the sample state differently')
for (const b of bad) { let ok = true; try { loads(b) } catch { ok = false }; if (ok) throw new Error(`the TypeScript ALM accepts ${JSON.stringify(b)}`) }
await Bun.file(file).delete()
out.push('test "state files round-trip and broken ones are refused" {', `    let text = ${q(JSON.stringify(good, null, 2))}`, '    assert parse_alm_state(text)?.json() == text')
for (const b of ['{broken', ...bad.map((x) => JSON.stringify(x))]) out.push(`    assert (try parse_alm_state(${q(b)})).is_err()`)
out.push('}', '')

const nasty = 'A<b>&\u001b[2J', hash = `0x${'1'.repeat(64)}`
const base = { poolSymbol: nasty, chainName: 'Base', strategy: 'lazy-syncing', reason: 'tick 5 is < low & more', oldRange: '[-100, 100)', newRange: '[0, 200)' }
out.push('test "messages match the TypeScript ALM" {', '    let symbol = "A<b>&\\u{1b}[2J"', '    let note = RebalanceNote { dry_run: true, symbol: symbol.clone(), chain_name: "Base", strategy: .LazySyncing, reason: "tick 5 is < low & more", from: TickRange { lower: -100, upper: 100 }, to: TickRange { lower: 0, upper: 200 } }',
  `    assert note.html() == ${q(rebalanceNotification({ ...base, dryRun: true }))}`, '    note.dry_run = false', `    note.hashes = ["${hash}", "0x2"]`, `    assert note.html() == ${q(rebalanceNotification({ ...base, dryRun: false, hashes: [hash, '0x2'] }))}`,
  `    assert error_html(symbol, "pass", "failed at https://rpc.example/v2/SECRET now") == ${q(errorNotification({ poolSymbol: nasty, phase: 'pass', message: 'failed at https://rpc.example/v2/SECRET now' }))}`,
  `    assert compound_html(true, symbol, 12.5, "AERO", []) == ${q(compoundNotification({ dryRun: true, poolSymbol: nasty, amountDecimal: 12.5, symbol: 'AERO' }))}`,
  `    assert compound_html(false, symbol, 2.0, "AERO", ["${hash}"]) == ${q(compoundNotification({ dryRun: false, poolSymbol: nasty, amountDecimal: 2, symbol: 'AERO', hashes: [hash] }))}`, '}')
console.log(out.join('\n'))
