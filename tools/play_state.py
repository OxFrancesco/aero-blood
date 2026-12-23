#!/usr/bin/env python3
"""Makes the saved copy of Base that `aero play` downloads: every slot and contract the app and the fork tests read.

    python3 tools/fork_e2e.py ./aero          fills the state server's file with what transactions touch
    python3 tools/play_state.py ./aero <out>  adds what the app reads and writes <out>, a gzipped anvil state

The block is the one in src/play.blood. Upload the result as `state.json.gz` to the release named there.
What the copy lacks reads as zero, so a pool that nothing here has quoted may refuse a trade.
"""
import gzip, json, os, re, subprocess, sys, tempfile, time, urllib.request
from concurrent.futures import ThreadPoolExecutor

AERO, OUT = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
HERE = os.path.dirname(os.path.abspath(__file__))
BLOCK = re.search(r'PLAY_BLOCK: u64 = (\d+)', open(os.path.join(HERE, '../src/play.blood')).read())[1]
SERVER, START = 'http://127.0.0.1:18539', time.time()
# The least liquidity in dollars for a token to be quoted on purpose.
LEAST = float(os.environ.get('AERO_PLAY_LEAST', 40_000))
WHO = '0x' + '1' * 40
# How many pools get deposits and stakes.
POOLS = int(os.environ.get('AERO_PLAY_POOLS', 14))
KEPT = os.path.expanduser(f'~/.cache/aero-fork/{BLOCK}.json')


def ask(path, body=None): return json.load(urllib.request.urlopen(urllib.request.Request(SERVER + path, json.dumps(body).encode() if body else b''), timeout=600))


def slot0(lp):
    r = ask('', {'jsonrpc': '2.0', 'id': 1, 'method': 'eth_call', 'params': [{'to': lp, 'data': '0x3850c7bd'}, 'latest']})['result']
    return [int(r[2 + i:66 + i], 16) for i in range(0, len(r) - 2, 64)]


def past_prices(pools):
    """Fees depend on a pool's prices of the last two minutes. On the copy time goes on, so it needs all of
    them, not only the ones a quote at this block reads. They are in a ring, one slot each, from slot 17."""
    out = []
    for p in pools:
        if not p['is_cl']: continue
        _, _, newest, size, *_ = slot0(p['lp'])
        out += [[p['lp'].lower(), '0x' + hex(17 + (newest - i) % size)[2:].rjust(64, '0')] for i in range(min(size, 64))]
    print(ask('/want', out), flush=True)


def read(words):
    r = subprocess.run([AERO, *words, '--json'], capture_output=True, text=True, env={**os.environ, 'HOME': home, 'XDG_CACHE_HOME': home, 'SUGAR_WALLET_DIR': home, 'SUGAR_RPC_URI_8453': SERVER}, timeout=600)
    print(f"{time.time() - START:6.1f}s  {' '.join(words)[:90]}{'' if r.returncode == 0 else '  FAILED ' + r.stderr.strip()[-160:]}", flush=True)
    return json.loads(r.stdout) if r.returncode == 0 else []


class Fork:
    """A copy that still asks the state server for what it lacks, which then keeps it."""
    url = 'http://127.0.0.1:18547'

    def __init__(self):
        self.home = tempfile.mkdtemp(prefix='aero-play-')
        self.anvil = subprocess.Popen(['anvil', '--port', '18547', '--chain-id', '31337', '--fork-url', SERVER, '--fork-block-number', BLOCK, '--block-time', '1', '--mixed-mining', '--auto-impersonate', '--gas-limit', '400000000', '--retries', '10', '--timeout', '120000', '--silent'], env={**os.environ, 'HOME': self.home})
        for _ in range(200):
            try: self.rpc('eth_chainId'); break
            except OSError: time.sleep(0.2)
        self.rpc('anvil_setBalance', WHO, hex(100 * 10**18)); self.rpc('anvil_setCode', WHO, '0x')

    def rpc(self, method, *params):
        r = json.load(urllib.request.urlopen(urllib.request.Request(self.url, json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode(), {'content-type': 'application/json'}), timeout=300))
        if 'error' in r: raise RuntimeError(str(r['error'])[:200])
        return r['result']

    def aero(self, *words):
        env = {**os.environ, 'HOME': self.home, 'XDG_CACHE_HOME': self.home, 'SUGAR_WALLET_DIR': self.home, 'AERO_PLAY': self.url}
        r = subprocess.run([AERO, *map(str, words), '--json'], capture_output=True, text=True, env=env, timeout=300)
        if r.returncode: raise RuntimeError(r.stderr.strip()[-600:])
        return json.loads(r.stdout)

    def do(self, *words):
        """Carries a plan out the way the app does: an estimate, then the transaction."""
        try:
            for t in self.aero(*words, '--dry-run', '--wallet', WHO)['transactions']:
                tx = {'from': WHO, 'to': t['to'], 'data': t['data'], 'value': hex(int(t.get('value') or 0))}
                self.rpc('eth_estimateGas', tx)
                h = self.rpc('eth_sendTransaction', {**tx, 'gas': hex(20_000_000)})
                while not (r := self.rpc('eth_getTransactionReceipt', h)): time.sleep(0.05)
                if int(r['status'], 16) != 1: raise RuntimeError('reverted')
            why = ''
        except (RuntimeError, subprocess.TimeoutExpired) as e:
            # A concentrated pool needs a range, and the message names one.
            range_ = re.search(r'--price-lower \S+ --price-upper [0-9.e+-]*[0-9]', str(e))
            if range_ and '--price-lower' not in words: return self.do(*words, *range_[0].split())
            why = f'  FAILED {e}'
        print(f"{time.time() - START:6.1f}s  {' '.join(map(str, words))[:150]}{why[:260]}", flush=True)


def transactions(pools):
    """What people do with the most used pools, now and as time goes on."""
    fork, usdc = Fork(), '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
    try:
        fork.do('swap', '20', 'ETH', 'USDC'); fork.do('swap', '5000', 'USDC', 'AERO')
        used = [p for p in sorted(pools, key=lambda p: -(p.get('tvl') or 0)) if usdc in (p['token0']['address'].lower(), p['token1']['address'].lower())][:POOLS]
        for p in used:
            other = p['token1'] if p['token0']['address'].lower() == usdc else p['token0']
            native = other['address'].lower() == '0x4200000000000000000000000000000000000006'
            if not native: fork.do('swap', '300', 'USDC', other['address'])
            fork.do('deposit', p['lp'], '100', 'USDC', '--stake')
            if native: fork.do('deposit', p['lp'], '50', 'USDC')
        for p in used: fork.do('lock', '100', '1y')
        stakes = [s['id'] for s in fork.aero('stakes', WHO)]
        for s, p in zip(stakes, used): fork.do('allocate', s, p['lp'])
        for minutes in (5, 60):
            fork.rpc('anvil_mine', hex(200), hex(minutes * 60 // 200))
            for x in fork.aero('positions', WHO):
                it = x['id'] if x['pool']['is_cl'] else x['pool']['lp']
                if int(x.get('staked') or 0): fork.do('claim-emissions', it)
            for s in stakes[:4]: fork.do('claim-rewards', s)
            for p in used[:6]: fork.do('deposit', p['lp'], '20', 'USDC', '--stake')
            for to in ('AERO', 'cbBTC', 'NVDAc'): fork.do('swap', '50', 'USDC', to)
        for x in fork.aero('positions', WHO):
            it = x['id'] if x['pool']['is_cl'] else x['pool']['lp']
            fork.do('unstake' if int(x.get('staked') or 0) else 'withdraw', it, *([] if int(x.get('staked') or 0) else ['50%']))
    finally: fork.anvil.kill()


def everything():
    pools, held = read(['pools']), {}
    for p in pools:
        for t in (p['token0'], p['token1']): held[t['address']] = held.get(t['address'], 0) + (p.get('tvl') or 0)
    coins = [a for a, usd in sorted(held.items(), key=lambda x: -x[1]) if usd >= LEAST and a not in ('ETH', '0x4200000000000000000000000000000000000006')]
    print(f'{len(coins)} tokens', flush=True)
    jobs = [['balances', WHO], ['positions', WHO], ['rewards'], ['stakes', WHO], ['stocks', 'list', '--wallet', WHO], ['swap', '1', 'ETH', 'USDC', '--dry-run', '--wallet', WHO]]
    jobs += [['quote', n, 'ETH', 'USDC'] for n in ('0.01', '0.1', '5', '10')]
    jobs += [['quote', n, 'USDC', to] for n in ('100', '10000') for to in ('ETH', 'AERO')] + [['quote', n, 'AERO', to] for n in ('100', '10000') for to in ('USDC', 'ETH')]
    jobs += [['history', p['lp']] for p in sorted(pools, key=lambda p: -(p.get('tvl') or 0))[:25]]
    jobs += [['quote', '1', 'ETH', a] for a in coins] + [['quote', '500', 'USDC', a] for a in coins[:60]]
    with ThreadPoolExecutor(3) as pool: list(pool.map(read, jobs))
    past_prices(pools)
    print('state:', ask('/fill'), flush=True)
    ask('/quiet', [])
    transactions(pools)
    print('state:', ask('/fill'), ask('/save'), flush=True)


os.makedirs(os.path.dirname(KEPT), exist_ok=True)
home = tempfile.mkdtemp(prefix='aero-play-')
if 'AERO_PLAY_ONLY_WRITE' not in os.environ:
    server = subprocess.Popen([sys.executable, os.path.join(HERE, 'fork_state.py'), '18539', BLOCK, KEPT])
    try:
        for _ in range(100):
            try: urllib.request.urlopen(urllib.request.Request(SERVER, b'{"method":"eth_chainId","id":1}')); break
            except OSError: time.sleep(0.3)
        everything()
    finally: server.terminate(); server.wait()

word = lambda x: '0x' + x[2:].rjust(64, '0')
accounts, slots = {}, 0
for k, v in json.load(open(KEPT)).items():
    method, params = k.split(' ', 1)
    if method not in ('eth_getStorageAt', 'eth_getCode', 'eth_getBalance', 'eth_getTransactionCount'): continue
    params = json.loads(params)
    a = accounts.setdefault(params[0], {'nonce': 0, 'balance': '0x0', 'code': '0x', 'storage': {}})
    if method == 'eth_getCode': a['code'] = v
    elif method == 'eth_getBalance': a['balance'] = v
    elif method == 'eth_getTransactionCount': a['nonce'] = int(v, 16)
    elif int(v, 16): a['storage'][word(params[1])] = word(v); slots += 1
state = {'block': None, 'accounts': accounts, 'best_block_number': None, 'blocks': [], 'transactions': [], 'historical_states': None}
with gzip.GzipFile(OUT, 'wb', 9, mtime=0) as f: f.write(json.dumps(state, separators=(',', ':')).encode())
print(f'{OUT}: {len(accounts)} accounts, {slots} slots, {os.path.getsize(OUT) / 1e6:.1f} MB after {time.time() - START:.0f}s')
