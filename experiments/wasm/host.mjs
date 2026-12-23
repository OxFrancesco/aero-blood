// Runs aero.wasm the way a Worker would: no system calls, the host does the network.
import { readFileSync } from 'node:fs'
const module = await WebAssembly.compile(readFileSync('aero.wasm')); console.log('imports', WebAssembly.Module.imports(module).map((i) => i.name).join(' '))
let answers, missing, last
const env = { aero_ask: (p, n) => { const b = dec.decode(new Uint8Array(e.memory.buffer, p >>> 0, n)); const a = answers.get(b); if (!a) { missing.add(b); return -1 } last = a; return a.length }, aero_take: (p) => { new Uint8Array(e.memory.buffer, p >>> 0, last.length).set(last) } }
const enc = new TextEncoder(), dec = new TextDecoder()
const { exports: e } = await WebAssembly.instantiate(module, { env })
e.__wasm_call_ctors?.()
const put = (t) => { const b = enc.encode(t), p = e.blood_alloc(Math.max(b.length, 1), 16) >>> 0; new Uint8Array(e.memory.buffer, p, b.length).set(b); return [p, b.length] }
const RPC = { 8453: 'https://mainnet.base.org' }
function call(request, now) {
  const [a, al] = put(JSON.stringify(request)); let room = 1 << 20
  for (;;) { const o = e.blood_alloc(room, 16) >>> 0, n = e.aero_run(a, al, BigInt(now), o, room) >>> 0
    const text = n <= room ? dec.decode(new Uint8Array(e.memory.buffer, o, n)) : null; e.blood_free(o, room); if (text) { e.blood_free(a, al); return JSON.parse(text) } room = n } }
export async function aero(request) {
  answers = new Map(); const now = Date.now(); let rounds = 0, wasm = 0, requests = 0
  for (;;) { missing = new Set(); const s = performance.now(), r = call(request, now); wasm += performance.now() - s; rounds++
    if (!missing.size) return { ...r, rounds, requests, wasm: Math.round(wasm) }
    if (rounds > 40) throw new Error('never finished')
    await Promise.all([...missing].map(async (body) => { requests++; let t
      for (let i = 0; i < 6; i++) { t = await (await fetch(RPC[8453], { method: 'POST', headers: { 'content-type': 'application/json' }, body })).text(); if (!/-3200[57]|limit/.test(t.slice(0, 200))) break; await new Promise((r) => setTimeout(r, 500 * (i + 1))) }
      answers.set(body, enc.encode(t)) })) } }
for (const q of [{ action: 'quote', chain: 8453, from_token: 'ETH', to_token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: '0.1', use_decimals: true }, { action: 'swap', chain: 8453, from_token: 'ETH', to_token: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", amount: '0.1', use_decimals: true, wallet: '0x1111111111111111111111111111111111111111' }]) {
  const s = Date.now(); try { const r = await aero(q); console.log(q.action, r.error ?? { out: r.result.amount_out_decimal ?? r.result.quote.amount_out_decimal, txs: r.result.transactions?.length, to: r.result.transactions?.[0].to }, { rounds: r.rounds, requests: r.requests, wasm_ms: r.wasm, total_ms: Date.now() - s }) } catch (x) { console.log(q.action, String(x).slice(0, 300)) } }
