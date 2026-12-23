// Drives a built `aero` with the software its users have: Chromium running the browser page, and
// the official WalletConnect SDK as the phone. The relay, the RPC and both wallets are stubs on
// localhost, and no key signs anything. Run from BeeGreat/packages/sugar:
//   bun <this file> <aero binary> [browser|walletconnect|reconcile|alm]
// The browser, reconcile and alm suites also accept the TypeScript CLI, as a script that runs src/cli.ts.
import { createRequire } from 'node:module'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const [aero, only] = process.argv.slice(2)
const here = createRequire(`${process.cwd()}/src/walletconnect.ts`)
const sender = '0x1111111111111111111111111111111111111111', target = '0x2222222222222222222222222222222222222222'
const root = mkdtempSync(join(tmpdir(), 'aero-e2e-'))
const checks: string[] = []
const check = (name: string, ok: unknown, detail?: unknown) => {
  if (!ok) throw new Error(`FAILED ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail)}`}`)
  checks.push(name)
}
const until = async <T>(name: string, read: () => T | undefined | false | Promise<T | undefined | false>, ms = 15_000): Promise<T> => {
  const end = Date.now() + ms
  while (Date.now() < end) { const value = await read(); if (value) return value; await Bun.sleep(25) }
  throw new Error(`timed out: ${name}`)
}
const hashOf = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`

// The chain: every known hash has a receipt. `transactions` answers eth_getTransactionByHash.
const transactions = new Map<string, object>()
const rpcMethods: string[] = []
// Requests for the method in `hold` wait until `release` is called.
let hold = '', held = 0, release = () => {}
const rpc = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
  const call = await request.json() as { id: number; method: string; params: string[] }
  rpcMethods.push(call.method)
  if (call.method === hold) await new Promise<void>((resolve) => { release = resolve; held++ })
  const result = call.method === 'eth_getTransactionReceipt' ? { status: '0x1', blockNumber: '0x10', transactionHash: call.params[0], from: sender, logs: [] }
    : call.method === 'eth_chainId' ? '0x2105'
    : call.method === 'eth_getTransactionByHash' ? transactions.get(call.params[0]!) ?? null : undefined
  return Response.json(result === undefined ? { jsonrpc: '2.0', id: call.id, error: { code: -32601, message: 'unexpected method' } } : { jsonrpc: '2.0', id: call.id, result })
} })

function home(name: string, env: Record<string, string> = {}) {
  const dir = join(root, name), bin = join(root, `${name}-bin`)
  mkdirSync(bin, { recursive: true })
  // The CLI asks the desktop to open the page. Record it and open nothing.
  writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\nprintf '%s\\n' "$1" >> ${join(bin, 'opened')}\n`)
  chmodSync(join(bin, 'xdg-open'), 0o755)
  const settings = { ...process.env, PATH: `${bin}:${process.env.PATH}`, SUGAR_WALLET_DIR: dir, SUGAR_RPC_URI_8453: `http://127.0.0.1:${rpc.port}`, ...env }
  const run = (args: string, answers: string[] = []) => {
    // `script` gives the CLI a terminal, so its questions work.
    const child = Bun.spawn(['script', '-qfec', `${aero} ${args}`, '/dev/null'], {
      stdin: 'pipe', stdout: 'pipe', stderr: 'pipe',
      env: settings,
    })
    const state = { output: '', code: undefined as number | undefined, child, exited: Promise.resolve(0) }
    const read = (async () => {
      const decoder = new TextDecoder()
      for await (const chunk of child.stdout) {
        state.output += decoder.decode(chunk, { stream: true })
        const asked = state.output.split('[y/N] ').length - 1
        while (answers.length > 0 && given < asked) { given++; child.stdin.write(`${answers.shift()}\r`); child.stdin.flush() }
      }
    })()
    let given = 0
    state.exited = child.exited.then(async (code) => { await read; state.code = code; return code })
    return state
  }
  const journal = (id: string) => JSON.parse(readFileSync(join(dir, 'executions', `${id}.json`), 'utf8'))
  const plan = (steps: { kind: string; hash?: string }[], owner = sender) => {
    const id = crypto.randomUUID()
    mkdirSync(join(dir, 'executions'), { recursive: true, mode: 0o755 })
    const now = Date.now()
    writeFileSync(join(dir, 'executions', `${id}.json`), JSON.stringify({ status: 'active', steps, plan: { id, chainId: 8453, sender: owner, createdAt: now, expiresAt: now + 600_000,
      steps: steps.map((_, i) => ({ role: i + 1 < steps.length ? 'approval' : 'action', transaction: { from: owner, to: target, data: `0x12${i}4`, value: '15' } })) } }))
    return id
  }
  return { dir, bin, settings, run, journal, plan, locks: () => readdirSync(join(dir, 'executions')).filter((name) => name.endsWith('.lock')), mode: (name: string) => statSync(join(dir, name)).mode & 0o777 }
}

async function browser() {
  const chrome = Bun.spawn(['chromium', '--headless=new', '--no-sandbox', '--disable-gpu', '--remote-debugging-port=0', `--user-data-dir=${join(root, 'chrome')}`, 'about:blank'], { stdout: 'ignore', stderr: 'pipe' })
  try {
    let log = ''
    void (async () => { for await (const chunk of chrome.stderr) log += new TextDecoder().decode(chunk) })()
    const endpoint = await until('chromium', () => /ws:\/\/\S+/.exec(log)?.[0], 30_000)
    const socket = new WebSocket(endpoint)
    await new Promise((resolve) => { socket.onopen = resolve })
    let next = 0
    const waiting = new Map<number, (value: any) => void>()
    socket.onmessage = (event) => { const reply = JSON.parse(String(event.data)); waiting.get(reply.id)?.(reply); waiting.delete(reply.id) }
    const cdp = (method: string, params: object = {}, sessionId?: string): Promise<any> => new Promise((resolve, reject) => {
      const id = ++next
      waiting.set(id, (reply) => reply.error ? reject(new Error(JSON.stringify(reply.error))) : resolve(reply.result))
      socket.send(JSON.stringify({ id, method, params, sessionId }))
    })
    // A wallet that starts on another chain and answers as window.plan says.
    const wallet = `(() => {
      const listeners = {}; let chain = '0x1'
      window.calls = []; window.plan = ['send']; window.account = '${sender}'; window.count = 0
      window.emit = (name, value) => (listeners[name] || []).forEach((f) => f(value))
      const provider = {
        on: (name, f) => { (listeners[name] ||= []).push(f) }, removeListener: () => {},
        request: async ({ method, params }) => {
          window.calls.push({ method, params })
          if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [window.account]
          if (method === 'eth_chainId') return chain
          if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; return null }
          if (method === 'eth_sendTransaction') {
            const step = window.plan.shift()
            if (step === 'reject') throw { code: 4001, message: 'User rejected the request.' }
            if (step === 'hang') return new Promise(() => {})
            window.count++
            return '0x' + String(window.count + 40).repeat(32)
          }
          throw new Error('unexpected ' + method)
        },
      }
      const announce = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { rdns: 'io.rabby', name: 'Rabby stub' }, provider } }))
      window.addEventListener('eip6963:requestProvider', announce)
    })()`
    const open = async (link: string, plan: string[]) => {
      const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' })
      const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true })
      await cdp('Page.enable', {}, sessionId)
      await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `${wallet}; window.plan = ${JSON.stringify(plan)}` }, sessionId)
      await cdp('Page.navigate', { url: link }, sessionId)
      const run = async (expression: string) => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value
      await until('wallet button', () => run(`document.querySelector('#wallets button')?.textContent === 'Connect Rabby stub'`))
      check('the token leaves the address bar', await run('location.hash') === '')
      await run(`document.querySelector('#wallets button').click()`)
      return { run, close: () => cdp('Target.closeTarget', { targetId }) }
    }
    const h = home('browser')
    const linkOf = (state: { output: string }) => until('link', () => /http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}/.exec(state.output)?.[0])

    const connect = h.run('wallet connect --browser')
    const link = await linkOf(connect)
    check('the page is opened once', (await until('xdg-open', () => { try { return readFileSync(join(h.bin, 'opened'), 'utf8') } catch { return undefined } })).trim() === link)
    const first = await open(link, [])
    check('connect succeeds', await connect.exited === 0 && connect.output.includes(`Selected Rabby stub: ${sender}`), connect.output)
    check('the page says it was closed', await until('page end', () => first.run(`document.getElementById('heading').textContent === 'Wallet disconnected'`)))
    check('the selection is private', h.mode('browser-wallet.json') === 0o600 && h.mode('.') === 0o700)
    await first.close()

    const id = h.plan([{ kind: 'ready' }, { kind: 'ready' }])
    const send = h.run(`executions resume --id ${id}`, ['y'])
    const tab = await open(await linkOf(send), ['send', 'reject'])
    check('a rejection fails the command', await send.exited !== 0 && send.output.includes('User rejected the request.'), send.output)
    check('the first step stays confirmed and the second unsent', JSON.stringify(h.journal(id).steps) === JSON.stringify([{ kind: 'confirmed', hash: `0x${'41'.repeat(32)}` }, { kind: 'ready' }]) && h.journal(id).status === 'active', h.journal(id))
    const asked = (await tab.run('window.calls')).filter((call: any) => call.method === 'eth_sendTransaction')
    check('the wallet got the exact transactions', JSON.stringify(asked.map((call: any) => call.params[0])) === JSON.stringify([0, 1].map((i) => ({ from: sender, to: target, data: `0x12${i}4`, value: '0xf', chainId: '0x2105' }))), asked)
    check('the wallet was switched to the right chain first', (await tab.run('window.calls')).some((call: any) => call.method === 'wallet_switchEthereumChain'))
    await tab.close()

    const again = h.run(`executions resume --id ${id}`, ['y'])
    const second = await open(await linkOf(again), ['send'])
    check('resuming sends only the second step', await again.exited === 0 && h.journal(id).status === 'complete' && await second.run('window.count') === 1, again.output)
    await second.close()

    const lost = h.plan([{ kind: 'ready' }])
    const hang = h.run(`executions resume --id ${lost}`, ['y'])
    const closing = await open(await linkOf(hang), ['hang'])
    await until('request', () => closing.run(`window.calls.some((call) => call.method === 'eth_sendTransaction')`))
    check('the step is submitting while the wallet decides', h.journal(lost).steps[0].kind === 'submitting' && h.locks().length === 1)
    await closing.close()
    check('closing the tab leaves an unknown outcome and no lock', await hang.exited !== 0 && hang.output.includes('executions reconcile') && h.journal(lost).steps[0].kind === 'submitting' && h.locks().length === 0, hang.output)

    const freed = h.run(`executions reconcile --id ${lost} --step 1 --not-sent`, ['y'])
    check('reconcile frees the step', await freed.exited === 0 && h.journal(lost).steps[0].kind === 'ready', freed.output)
    const stopping = h.run(`executions resume --id ${lost}`, ['y'])
    const switching = await open(await linkOf(stopping), ['hang'])
    await until('request', () => switching.run(`window.calls.some((call) => call.method === 'eth_sendTransaction')`))
    stopping.child.stdin.write('\u0003'); stopping.child.stdin.flush()
    check('Ctrl+C keeps the unknown outcome and releases the lock', await stopping.exited !== 0 && h.journal(lost).steps[0].kind === 'submitting' && h.locks().length === 0, stopping.output)
    await switching.close()

    const other = h.run(`executions reconcile --id ${lost} --step 1 --not-sent`, ['y'])
    await other.exited
    const changed = h.run(`executions resume --id ${lost}`, ['y'])
    const page = await open(await linkOf(changed), ['hang'])
    await until('request', () => page.run(`window.calls.some((call) => call.method === 'eth_sendTransaction')`))
    await page.run(`window.emit('accountsChanged', ['${target}'])`)
    check('an account change ends the selection', await changed.exited !== 0 && !readdirSync(h.dir).includes('browser-wallet.json'), changed.output)
  } finally { chrome.kill(); await chrome.exited }
}

async function walletconnect() {
  const { SignClient } = await import(here.resolve('@walletconnect/sign-client'))
  const sign = createRequire(here.resolve('@walletconnect/sign-client'))
  const { verifyJWT, decodeJWT } = createRequire(sign.resolve('@walletconnect/core'))('@walletconnect/relay-auth')
  // A relay that stores what nobody reads yet, as the real one does.
  const readers = new Map<string, Set<any>>(), stored = new Map<string, any[]>()
  const logins: { ok: boolean; ua: string }[] = []
  let relayUrl = '', pushes = 1_000_000
  const push = (socket: any, topic: string, item: any) => socket.send(JSON.stringify({ id: ++pushes, jsonrpc: '2.0', method: 'irn_subscription', params: { id: 'sub', data: { topic, ...item } } }))
  const subscribe = (socket: any, topic: string) => {
    if (!readers.has(topic)) readers.set(topic, new Set())
    readers.get(topic)!.add(socket)
    for (const item of stored.get(topic) ?? []) push(socket, topic, item)
    stored.delete(topic)
  }
  const publish = (from: any, topic: string, message: string, tag: number) => {
    const item = { message, tag, publishedAt: Date.now() }
    const others = [...readers.get(topic) ?? []].filter((socket) => socket !== from)
    if (others.length === 0) stored.set(topic, [...stored.get(topic) ?? [], item])
    for (const socket of others) push(socket, topic, item)
  }
  const relay = Bun.serve({ hostname: '127.0.0.1', port: 0,
    async fetch(request, server) {
      const url = new URL(request.url), auth = url.searchParams.get('auth') ?? ''
      const login = { ok: await verifyJWT(auth).catch(() => false) && decodeJWT(auth).payload.aud === relayUrl && Boolean(url.searchParams.get('projectId')), ua: url.searchParams.get('ua') ?? '' }
      logins.push(login)
      return login.ok && server.upgrade(request) ? undefined : new Response('no', { status: 401 })
    },
    websocket: {
      close(socket) { for (const set of readers.values()) set.delete(socket) },
      message(socket, raw) {
        const call = JSON.parse(String(raw))
        if (!call.method) return
        const { params } = call
        let result: unknown = true
        if (call.method === 'irn_batchFetchMessages') { result = { messages: params.topics.flatMap((topic: string) => (stored.get(topic) ?? []).map((item) => ({ topic, ...item }))), hasMore: false }; for (const topic of params.topics) stored.delete(topic) }
        socket.send(JSON.stringify({ id: call.id, jsonrpc: '2.0', result }))
        if (call.method === 'irn_subscribe') subscribe(socket, params.topic)
        if (call.method === 'irn_batchSubscribe') for (const topic of params.topics) subscribe(socket, topic)
        if (call.method === 'irn_unsubscribe') readers.get(params.topic)?.delete(socket)
        if (call.method === 'irn_publish') publish(socket, params.topic, params.message, params.tag)
        if (call.method === 'wc_proposeSession') { subscribe(socket, params.pairingTopic); publish(socket, params.pairingTopic, params.sessionProposal, 1100) }
        if (call.method === 'wc_approveSession') { subscribe(socket, params.sessionTopic); publish(socket, params.pairingTopic, params.sessionProposalResponse, 1101); publish(socket, params.sessionTopic, params.sessionSettlementRequest, 1102) }
      },
    } })
  relayUrl = `ws://127.0.0.1:${relay.port}`
  const phone = await SignClient.init({ projectId: 'stub', relayUrl, logger: 'silent', storageOptions: { database: ':memory:' }, metadata: { name: 'Phone\u001b[2J wallet', description: '', url: 'https://example.com', icons: [] } })
  const script: string[] = [], requests: any[] = []
  let topic = ''
  phone.on('session_proposal', async ({ id }: any) => {
    const approved = await phone.approve({ id, namespaces: { eip155: { accounts: [`eip155:8453:${sender}`, `eip155:10:${target}`], chains: ['eip155:8453', 'eip155:10'], methods: ['eth_sendTransaction'], events: ['accountsChanged', 'chainChanged'] } } })
    topic = approved.topic
  })
  phone.on('session_request', async (event: any) => {
    requests.push(event)
    const step = script.shift(), id = event.id
    if (step === 'send') await phone.respond({ topic: event.topic, response: { id, jsonrpc: '2.0', result: hashOf(requests.length + 80) } })
    if (step === 'reject') await phone.respond({ topic: event.topic, response: { id, jsonrpc: '2.0', error: { code: 5000, message: 'User rejected.' } } })
  })
  let ended = false
  phone.on('session_delete', () => { ended = true })

  const h = home('walletconnect', { WALLETCONNECT_RELAY_URL: relayUrl })
  const connect = h.run('wallet connect')
  const uri = await until('pairing link', () => /wc:[0-9a-f]{64}@2\?\S+/.exec(connect.output)?.[0])
  await phone.pair({ uri })
  check('the official SDK pairs with the CLI', await connect.exited === 0 && connect.output.includes(`Connected Phone[2J wallet: ${sender} (chains: 8453)`), connect.output)
  check('every relay login has a valid signature', logins.length > 1 && logins.every((login) => login.ok), logins)
  check('the session files are private', h.mode('walletconnect-keys.json') === 0o600 && h.mode('walletconnect-session.json') === 0o600 && h.mode('.') === 0o700)
  const record = JSON.parse(readFileSync(join(h.dir, 'walletconnect-session.json'), 'utf8'))
  process.env.SUGAR_WALLET_DIR = h.dir
  const { loadWalletConnectRecord } = await import(join(process.cwd(), 'src/wallet.ts'))
  check('the TypeScript CLI reads the same record', JSON.stringify(loadWalletConnectRecord()) !== undefined && loadWalletConnectRecord()?.topic === topic && record.version === 2 && record.accounts.length === 2, record)

  script.push('send', 'reject')
  const id = h.plan([{ kind: 'ready' }, { kind: 'ready' }])
  const send = h.run(`executions resume --id ${id}`, ['y'])
  check('a rejection on the phone fails the command', await send.exited !== 0 && send.output.includes('The wallet rejected this transaction'), send.output)
  check('only the sent step is confirmed', JSON.stringify(h.journal(id).steps) === JSON.stringify([{ kind: 'confirmed', hash: hashOf(81) }, { kind: 'ready' }]), h.journal(id))
  check('the phone got the exact transaction', requests[0].params.chainId === 'eip155:8453' && JSON.stringify(requests[0].params.request.params) === JSON.stringify([{ from: sender, to: target, data: '0x1204', value: '0xf' }]), requests[0])

  // Changes while the CLI is not running: the SDK updates and extends the session.
  const { acknowledged } = await phone.update({ topic, namespaces: { eip155: { accounts: [`eip155:8453:${sender}`, `eip155:57073:${sender}`], chains: ['eip155:8453', 'eip155:57073'], methods: ['eth_sendTransaction'], events: ['accountsChanged', 'chainChanged'] } } })
  script.push('send')
  const again = h.run(`executions resume --id ${id}`, ['y'])
  await acknowledged()
  check('the CLI applies an update it missed, then finishes the plan', await again.exited === 0 && h.journal(id).status === 'complete' && JSON.parse(readFileSync(join(h.dir, 'walletconnect-session.json'), 'utf8')).chains.includes(57073), again.output)

  const gone = h.run('wallet disconnect')
  check('disconnecting reaches the phone', await gone.exited === 0 && await until('session_delete', () => ended) && !readdirSync(h.dir).some((name) => name.startsWith('walletconnect')), gone.output)
  await phone.core.relayer.transportClose()
  relay.stop(true)
}

async function reconcile() {
  const h = home('reconcile')
  const id = h.plan([{ kind: 'confirmed', hash: hashOf(1) }, { kind: 'submitting' }])
  const before = JSON.stringify(h.journal(id))
  const attempt = async (args: string, answers: string[], expected: string, changes = false) => {
    const state = h.run(`executions reconcile --id ${id} ${args}`, answers)
    await state.exited
    check(`reconcile ${args}: ${expected}`, state.output.includes(expected) && (JSON.stringify(h.journal(id)) !== before) === changes && h.locks().length === 0, state.output)
  }
  await attempt('--step 2', [], 'pass either --hash')
  await attempt('--step 2 --not-sent --hash 0x12', [], 'pass either --hash')
  await attempt('--step 3 --not-sent', [], 'steps 1 to 2')
  await attempt('--step 1 --not-sent', [], 'Step 1 is confirmed')
  await attempt('--step 2 --hash 0x12', [], 'must be a 0x transaction hash')
  await attempt(`--step 2 --hash ${hashOf(1)}`, [], 'Step 1 already has this hash')
  await attempt('--step 2 --not-sent', ['n'], 'never sent?')
  await attempt('--step 2 --not-sent', ['\u0003'], 'Cancelled.')
  const piped = Bun.spawnSync([aero!, 'executions', 'reconcile', '--id', id, '--step', '2', '--not-sent'], { stdin: new TextEncoder().encode('y\n'), env: { ...process.env, SUGAR_WALLET_DIR: h.dir } })
  check('a piped yes is not a confirmation', piped.exitCode !== 0 && piped.stderr.toString().includes('interactive terminal') && JSON.stringify(h.journal(id)) === before)
  for (const command of ['cancel', 'resume']) {
    const forced = Bun.spawnSync([aero!, 'executions', command, '--id', h.plan([{ kind: 'ready' }])], { stdin: new TextEncoder().encode('y\n'), env: { ...process.env, SUGAR_WALLET_DIR: h.dir } })
    check(`${command} needs a terminal too`, forced.exitCode !== 0 && forced.stderr.toString().includes('interactive terminal'), forced.stderr.toString())
  }
  for (const name of readdirSync(join(h.dir, 'executions'))) if (!name.startsWith(id)) rmSync(join(h.dir, 'executions', name))
  await attempt(`--step 2 --hash ${hashOf(9)}`, ['n'], 'the RPC does not know this transaction')
  transactions.set(hashOf(9), { from: target, to: target, input: '0x1214', value: '0xf' })
  await attempt(`--step 2 --hash ${hashOf(9)}`, ['n'], 'does not match the step')
  transactions.set(hashOf(9), { from: sender, to: target, input: '0x1214', value: '0xf' })
  await attempt(`--step 2 --hash ${hashOf(9)}`, ['y'], 'Recorded.', true)
  check('the hash is recorded as submitted', JSON.stringify(h.journal(id).steps[1]) === JSON.stringify({ kind: 'submitted', hash: hashOf(9) }))
  const undo = h.run(`executions reconcile --id ${id} --step 2 --not-sent`, ['y'])
  check('a transaction the network has cannot be called unsent', await undo.exited !== 0 && undo.output.includes('was sent'), undo.output)
  const resume = h.run(`executions resume --id ${id}`, ['y'])
  await resume.exited
  check('without a wallet the plan stays as it is', resume.output.includes('no wallet configured') && h.journal(id).status === 'active', resume.output)
  writeFileSync(join(h.dir, 'browser-wallet.json'), JSON.stringify({ version: 1, address: sender, peer: 'Rabby' }))
  check('the steps are shown before the question', resume.output.includes(hashOf(9)) && resume.output.indexOf(hashOf(9)) < resume.output.indexOf('[y/N] '), resume.output)
  const done = h.run(`executions resume --id ${id}`, ['y'])
  check('resume completes from the receipt without opening a wallet', await done.exited === 0 && h.journal(id).status === 'complete' && !readdirSync(h.bin).includes('opened'), done.output)
}

/** Stops the ALM while it reads receipts and holds both locks. It has nothing to sign: its cycle is unfinished. */
async function alm() {
  // "test test ... junk", sealed by the TypeScript CLI. Never fund it.
  const owner = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', pool = target, cycle = crypto.randomUUID()
  const sealed = '{"version":1,"kind":"mnemonic","address":"0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266","sealed":{"v":1,"kdf":"scrypt","n":32768,"r":8,"p":1,"salt":"s8ioT7dG+J+VwYOUqyIMWw==","iv":"AOtg7PecgzdK63sU","tag":"87ZOkxCBam5tFSEgyAA8/w==","ciphertext":"TfXrjfYxGRUpOKuiZDA3lbcVQQJrU+fTNSFId47Tte3h1gL9R6Vu0CUsv2AMGO+mUna53T88c5a+AVQ="}}'
  const h = home('alm', { SUGAR_WALLET_PASSPHRASE: 'correct horse' })
  const id = h.plan([{ kind: 'submitted', hash: hashOf(5) }, { kind: 'submitted', hash: hashOf(6) }], owner)
  const before = JSON.stringify(h.journal(id))
  writeFileSync(join(h.dir, 'wallet.enc'), Buffer.from(sealed).toString('base64'))
  writeFileSync(join(h.dir, 'alm.json'), JSON.stringify({ version: 1, positions: [{ pool }] }))
  writeFileSync(join(h.dir, 'alm-state.json'), JSON.stringify({ [`8453:${owner.toLowerCase()}:${pool}`]: { rebalances: [], cycle: { id: cycle, kind: 'rebalance', chain: 8453, wallet: owner, pool, positionId: '42',
    tickLower: 0, tickUpper: 100, startedAt: 1, balances: {}, phases: [{ name: 'withdraw', executionId: id }], status: { kind: 'active' } } } }))
  const locks = () => (readdirSync(h.dir, { recursive: true }) as string[]).filter((name) => name.endsWith('.lock')).sort()
  for (const args of ['serve --execute', `alm recover --id ${cycle}`, `alm resolve --id ${cycle} --note checked`]) {
    const name = args.split(' --')[0]
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
      hold = 'eth_getTransactionReceipt'; held = 0
      const child = Bun.spawn([aero!, ...args.split(' ')], { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore', env: h.settings })
      await until(`${name} asks for a receipt`, () => held > 0)
      check(`${name} holds both locks`, JSON.stringify(locks()) === JSON.stringify(['alm-state.json.lock', `executions/8453-${owner}.lock`]), locks())
      child.kill(signal)
      await Bun.sleep(100)
      hold = ''; release()
      const ended = await Promise.race([child.exited, Bun.sleep(5000).then(() => 'still running')])
      if (ended === 'still running') child.kill('SIGKILL')
      check(`${signal} ends ${name}, releases both locks and leaves its transactions to recover`, ended !== 'still running' && locks().length === 0 && JSON.stringify(h.journal(id)) === before, [ended, locks(), h.journal(id)])
    }
  }
  const alone = h.run(`executions resume --id ${id}`)
  check('an ALM phase cannot be resumed alone', await alone.exited !== 0 && alone.output.includes('ALM phases cannot be resumed independently'), alone.output)
  const recover = h.run(`alm recover --id ${cycle}`)
  check('the cycle can still be recovered', await recover.exited === 0 && h.journal(id).status === 'complete' && locks().length === 0, recover.output)
}

try {
  const suites = { browser, walletconnect, reconcile, alm }
  for (const [name, suite] of Object.entries(suites)) if (!only || only === name) await suite()
  check('nothing was broadcast', !rpcMethods.includes('eth_sendRawTransaction'))
  console.log(`${checks.length} checks passed\n  ${checks.join('\n  ')}`)
} catch (cause) {
  console.log(`after ${checks.length} passing checks\n${cause instanceof Error ? cause.message : String(cause)}`)
  process.exitCode = 1
} finally {
  rpc.stop(true)
  rmSync(root, { recursive: true, force: true })
}
process.exit()
