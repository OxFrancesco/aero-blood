// Records and replays JSON-RPC so both versions see the same chain.
//   bun tools/proxy.ts record <dir> <port>   forwards misses upstream and saves the answers
//   bun tools/proxy.ts replay <dir> <port>   answers only from <dir>; a miss is an error
// The path selects the chain: http://127.0.0.1:<port>/8453
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const [mode, dir, port] = process.argv.slice(2) as [string, string, string]
const upstream: Record<string, string> = {
  '10': 'https://mainnet.optimism.io https://optimism.gateway.tenderly.co', '130': 'https://mainnet.unichain.org', '1135': 'https://lisk.drpc.org',
  '8453': 'https://base-mainnet.g.alchemy.com/public https://base.gateway.tenderly.co https://base.drpc.org https://mainnet.base.org', '42220': 'https://forno.celo.org',
}
// BLOCKS=8453:0x4000000,10:0x9000000 answers `latest` from those blocks, to record an earlier day.
const pinned = new Map((process.env.BLOCKS ?? '').split(',').filter(Boolean).map((x) => x.split(':') as [string, string]))
mkdirSync(dir, { recursive: true })
const store = new Map<string, string>()
const file = join(dir, 'rpc.jsonl')
if (existsSync(file)) for (const line of readFileSync(file, 'utf8').split('\n')) if (line) { const { k, v } = JSON.parse(line); store.set(k, v) }
const latency = Number(process.env.LATENCY_MS ?? 0)
let log: string[] = []
const fresh = () => ({ http: 0, calls: 0, misses: 0, bytesIn: 0, bytesOut: 0 })
let stats = fresh()

let turn = 0
const pending = new Map<string, Promise<string>>()
async function forward(chain: string, key: string, body: any): Promise<string> {
  const block = pinned.get(chain)
  if (block) body = { ...body, params: body.params.map((p: any) => (p === 'latest' ? block : p)) }
  const urls = upstream[chain]!.split(' ')
  const first = turn++
  for (let attempt = 0; ; attempt++) {
    // Public endpoints are throttled, so each request starts at another one.
    const r = await fetch(urls[(first + attempt) % urls.length]!, { signal: AbortSignal.timeout(20_000), method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: body.method, params: body.params }) }).catch(() => undefined)
    const text = r?.ok ? await r.text() : ''
    if (text) {
      const parsed = JSON.parse(text)
      const answer = JSON.stringify(parsed.error ? { error: parsed.error } : { result: parsed.result })
      // A throttled call is a passing failure, so it is retried here instead of being recorded.
      if (!(parsed.error && (/limit|capacity|timeout|timed out|too many/i.test(parsed.error.message ?? '') || [-32005, -32002, 429].includes(parsed.error.code)))) {
        store.set(key, answer)
        appendFileSync(file, JSON.stringify({ k: key, v: answer }) + '\n')
        return answer
      }
    }
    if (attempt >= 12) throw new Error(`upstream failed: ${r?.status}`)
    await Bun.sleep(200 * 2 ** Math.min(attempt, 4))
  }
}

async function answerOne(path: string, body: any): Promise<Response> {
  body.params ??= []
  const key = `${path}:${body.method}:${JSON.stringify(body.params.map((p: any) => (p && typeof p === 'object' ? { to: p.to, data: p.data } : p))).toLowerCase()}`
  let answer = store.get(key)
  stats.calls++
  if (!answer) stats.misses++
  log.push(`${answer ? 'hit' : 'miss'} ${key.slice(0, 160)} ${Bun.hash(key)}`)
  if (!answer) {
    if (mode === 'replay') return Response.json({ jsonrpc: '2.0', id: body.id, error: { code: -32000, message: 'not recorded' } })
    if (!pending.has(key)) pending.set(key, forward(path, key, body).finally(() => pending.delete(key)))
    try { answer = await pending.get(key)! } catch (e) { return new Response(String(e), { status: 503 }) }
  }
  if (latency) await Bun.sleep(latency)
  return new Response(`{"jsonrpc":"2.0","id":${JSON.stringify(body.id)},${answer.slice(1)}`, { headers: { 'content-type': 'application/json' } })
}

Bun.serve({
  port: Number(port), hostname: '127.0.0.1', idleTimeout: 60, maxRequestBodySize: 64 << 20,
  async fetch(request) {
    const path = new URL(request.url).pathname.slice(1)
    if (path === 'log') { const out = log; log = []; return Response.json(out) }
    // Requests, calls and body bytes since the last time this was read.
    if (path === 'stats') { const out = stats; stats = fresh(); log = []; return Response.json(out) }
    const text = await request.text()
    stats.http++
    stats.bytesIn += text.length
    const sized = async (r: Response) => { const out = await r.text(); stats.bytesOut += out.length; return new Response(out, { status: r.status, headers: { 'content-type': 'application/json' } }) }
    const body: any = JSON.parse(text)
    // web3.py sends lists of requests.
    if (!Array.isArray(body)) return sized(await answerOne(path, body))
    const parts = await Promise.all(body.map((one) => answerOne(path, one)))
    if (parts.some((p) => !p.ok)) return new Response('upstream failed', { status: 503 })
    return sized(new Response(`[${(await Promise.all(parts.map((p) => p.text()))).join(',')}]`))
  },
})
console.log(`${mode} on ${port}, ${store.size} answers`)
