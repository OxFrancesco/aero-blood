// Explains the differences in a `run.py results` file: tokens, prices, routes and decoded swap commands.
//   node compare.mjs <results.json>      (needs viem, so run it from the folder with official/node_modules)
import { decodeAbiParameters, decodeFunctionData, parseAbi } from 'viem'
import { readFileSync } from 'node:fs'
const { data } = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const execute = parseAbi(['function execute(bytes commands, bytes[] inputs) payable', 'function approve(address spender, uint256 amount)', 'function approve(address token, address spender, uint160 amount, uint48 expiration)'])
const kinds = { '00': ['v3 swap', 'address,uint256,uint256,bytes,bool,bool'], '08': ['v2 swap', 'address,uint256,uint256,bytes,bool,bool'], '0b': ['wrap', 'address,uint256'], '0c': ['unwrap', 'address,uint256'], '04': ['sweep', 'address,address,uint256'], '07': ['transfer from', 'address,address,uint256'] }
export const decode = ({ to, data, value }) => {
  const f = decodeFunctionData({ abi: execute, data })
  if (f.functionName !== 'execute') return `${f.functionName} ${to} ${f.args.join(' ')}`
  const [commands, inputs] = f.args
  return `execute ${to} value ${value}\n` + inputs.map((input, i) => {
    const code = commands.slice(2 + i * 2, 4 + i * 2)
    const [name, types] = kinds[code] ?? [code, 'bytes']
    return `      ${name}: ${decodeAbiParameters(types.split(',').map((type) => ({ type })), input).join(', ')}`
  }).join('\n')
}
for (const [name, versions] of Object.entries(data)) {
  console.log(`\n## ${name}`)
  if (name === 'list tokens') {
    const maps = Object.fromEntries(Object.entries(versions).map(([v, list]) => [v, new Map(list.map((t) => [t.address, t]))]))
    const [a, b] = [maps['official, Node'], maps.Blood]
    for (const [v, m] of Object.entries(maps)) console.log(`  ${v}: ${m.size} tokens, ${[...m.values()].filter((t) => t.price > 0).length} with a price`)
    console.log('  only official:', [...a.keys()].filter((k) => !b.has(k)).map((k) => `${a.get(k).symbol} ${k}`).join(', ') || 'none')
    console.log('  only Blood:', [...b.keys()].filter((k) => !a.has(k)).map((k) => `${b.get(k).symbol} ${k}`).join(', ') || 'none')
    const both = [...a.keys()].filter((k) => b.has(k))
    console.log('  symbol differs:', both.filter((k) => a.get(k).symbol !== b.get(k).symbol).map((k) => `${a.get(k).symbol}/${b.get(k).symbol}`).join(', ') || 'none')
    console.log('  decimals differ:', both.filter((k) => a.get(k).decimals !== b.get(k).decimals).length)
    const ratios = both.filter((k) => a.get(k).price > 0 && b.get(k).price > 0).map((k) => [a.get(k).price / b.get(k).price, a.get(k).symbol]).sort((x, y) => x[0] - y[0])
    const mid = ratios[ratios.length >> 1][0]
    console.log(`  price ratio official/Blood: median ${mid}, within 0.01% of it: ${ratios.filter(([r]) => Math.abs(r / mid - 1) < 1e-4).length} of ${ratios.length}`)
    console.log('  outliers:', ratios.filter(([r]) => Math.abs(r / mid - 1) >= 1e-4).map(([r, s]) => `${s} ${r.toFixed(4)}`).join(', '))
    console.log('  priced only by official:', both.filter((k) => a.get(k).price > 0 && !(b.get(k).price > 0)).map((k) => a.get(k).symbol).join(', ') || 'none', '| only by Blood:', both.filter((k) => !(a.get(k).price > 0) && b.get(k).price > 0).map((k) => a.get(k).symbol).join(', ') || 'none')
  } else for (const [v, x] of Object.entries(versions)) {
    if (x.txs) console.log(`  ${v}\n    ${x.txs.map(decode).join('\n    ')}`)
    else console.log(`  ${v}: ${x.out} via ${x.route.map((h) => `${h.type}@${h.lp.slice(0, 8)} ${h.from.slice(0, 6)}>${h.to.slice(0, 6)}`).join(' ')}`)
  }
}
