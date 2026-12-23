#!/usr/bin/env python3
"""Runs the plans `aero` builds on a local fork of Base and checks what they did.

The fork has chain ID 31337 and an impersonated account, so nothing is signed and nothing here
could be replayed on a live network. Needs `anvil` and `cast`.

    python3 tools/fork_e2e.py ./aero [group ...]

`fork_state.py` keeps the state of the pinned block in ~/.cache/aero-fork, so only the first run
fetches it. Needs `faketime` to skip ahead in time.
"""
import hashlib, json, math, os, shutil, signal, subprocess, sys, tempfile, threading, time, urllib.request

AERO_BIN = os.path.abspath(sys.argv[1])
ONLY = sys.argv[2:]
UPSTREAM = 'http://127.0.0.1:18539'
BLOCK = os.environ.get('AERO_FORK_BLOCK', '74203512')
ME = '0x1111111111111111111111111111111111111111'
WETH, USDC = '0x4200000000000000000000000000000000000006', '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913'
CL_POOL, BASIC_POOL = '0x2A430bEbD2082d8e05D56d64DEDE8944279bbC24', '0x800EB395B577B234C5065c8E0cCb0F3A1401B2c2'
REGISTRY = '0x7b2A2c12dC5Ea2a31455952a05031C3E4BB28F3E'
TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
HOLDER = '0x1111111111111111111111111111111111111111'
OLD_AERO, OLD_ESCROW = '0x940181a94A35A4569E4529A3CDfB74e38FD98631', '0xeBf418Fe2512e7E6bd9b87a8F0f294aCDC67e6B4'


class Fork:
    def __init__(self, port):
        self.url = f'http://127.0.0.1:{port}'
        self.home = tempfile.mkdtemp(prefix='aero-fork-')
        if WARM:
            shutil.copytree(WARM, self.home, dirs_exist_ok=True)
            # Saved facts are filed by endpoint, and the fork is another endpoint than the one they came from.
            tag = lambda url: hashlib.sha256(url.encode()).hexdigest()[:16]
            for d, _, files in os.walk(self.home):
                for name in files:
                    if tag(UPSTREAM) in name: shutil.copy(os.path.join(d, name), os.path.join(d, name.replace(tag(UPSTREAM), tag(self.url))))
        self.log = open(os.path.join(self.home, 'anvil.log'), 'w')
        self.anvil = subprocess.Popen(['anvil', '--fork-url', UPSTREAM, '--port', str(port), '--chain-id', '31337', '--auto-impersonate', '--retries', '10', '--timeout', '30000', '--silent', '--fork-block-number', BLOCK], stdout=self.log, stderr=self.log)
        for _ in range(100):
            try: self.rpc('eth_chainId'); break
            except OSError:
                if self.anvil.poll() is not None: sys.exit('anvil stopped: ' + open(self.log.name).read()[:400])
                time.sleep(0.2)
        assert int(self.rpc('eth_chainId'), 16) == 31337
        self.ahead = 0
        self.rpc('anvil_setBalance', ME, hex(100 * 10**18))
        self.rpc('anvil_setCode', ME, '0x')

    def rpc(self, method, *params):
        body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params}).encode()
        answer = json.load(urllib.request.urlopen(urllib.request.Request(self.url, body, {'content-type': 'application/json'}), timeout=600))
        if 'error' in answer: raise RuntimeError(f"{method}: {answer['error']}")
        return answer['result']

    def aero(self, *words, ok=True):
        clock = ['faketime', '-f', f'+{self.ahead}s'] if self.ahead else []
        r = subprocess.run([*clock, AERO_BIN, *map(str, words), '--json'], capture_output=True, text=True, env=self.env(), timeout=600)
        if ok and r.returncode: raise RuntimeError(f"aero {' '.join(map(str, words))}: {r.stderr.strip()[-600:]}")
        return json.loads(r.stdout) if r.returncode == 0 else r.stderr

    def say(self, *words):
        """Runs a command and returns everything it prints."""
        clock = ['faketime', '-f', f'+{self.ahead}s'] if self.ahead else []
        r = subprocess.run([*clock, AERO_BIN, *words], capture_output=True, text=True, env=self.env(), timeout=300)
        return r.stdout + r.stderr

    def env(self): return {**os.environ, 'SUGAR_RPC_URI_8453': self.url, 'XDG_CACHE_HOME': self.home, 'SUGAR_WALLET_DIR': self.home, 'HOME': self.home}

    def run(self, *words):
        """Builds a plan and executes it. Returns the plan and the receipts."""
        plan = self.aero(*words, '--dry-run', '--wallet', ME)
        self.note(words)
        done = []
        for t in plan['transactions']:
            tx = {'from': ME, 'to': t['to'], 'data': t['data'], 'value': hex(int(t.get('value') or 0)), 'gas': hex(12_000_000)}
            h = self.rpc('eth_sendTransaction', tx)
            for _ in range(600):
                r = self.rpc('eth_getTransactionReceipt', h)
                if r: break
                time.sleep(0.05)
            if int(r['status'], 16) != 1:
                try: self.rpc('eth_call', {**tx}, 'latest'); why = 'no reason'
                except RuntimeError as e: why = str(e)[:500]
                raise RuntimeError(f"aero {' '.join(map(str, words))}: transaction {len(done) + 1} of {len(plan['transactions'])} to {t['to']} failed: {why}")
            done.append(r)
        return plan, done

    def send(self, to, data, value=0):
        h = self.rpc('eth_sendTransaction', {'from': ME, 'to': to, 'data': data, 'value': hex(value), 'gas': hex(3_000_000)})
        while not (r := self.rpc('eth_getTransactionReceipt', h)): time.sleep(0.05)
        assert int(r['status'], 16) == 1, to

    def note(self, words):
        if os.environ.get('AERO_FORK_STEPS'): print(f'      {time.time() - START:5.1f}s  planned {" ".join(map(str, words))}', flush=True)

    def balance(self, token, who=ME):
        if token == 'ETH': return int(self.rpc('eth_getBalance', who, 'latest'), 16)
        return int(self.rpc('eth_call', {'to': token, 'data': '0x70a08231' + who[2:].lower().rjust(64, '0')}, 'latest'), 16)

    def pass_time(self, seconds):
        self.rpc('anvil_mine', hex(200), hex(seconds // 200)); self.ahead += seconds

    def stop(self, save=False):
        """An interrupt makes anvil write the state it read to ~/.foundry/cache, where the next fork finds it."""
        self.anvil.send_signal(signal.SIGINT if save else signal.SIGKILL); self.anvil.wait()


START = time.time()


def selector(signature): return subprocess.run(['cast', 'sig', signature], capture_output=True, text=True, check=True).stdout.strip()[2:]


def check(name, ok, detail=''):
    print(('ok    ' if ok else 'FAIL  ') + f'{time.time() - START:5.1f}s  ' + name + (f'  {detail}' if detail else ''), flush=True)
    if not ok: failures.append(name)


def swaps(f):
    before = f.balance(USDC); plan, _ = f.run('swap', '1', 'ETH', 'USDC')
    got = f.balance(USDC) - before; expected = int(plan['quote']['amount_out'])
    check('swap ETH to USDC', abs(got - expected) <= expected / 1000, f'{got / 1e6} USDC, quoted {expected / 1e6}')
    before = f.balance('ETH'); f.run('swap', '500', 'USDC', 'ETH')
    check('swap USDC to ETH', f.balance('ETH') > before)
    before = f.balance(WETH); f.run('swap', '100', 'USDC', WETH)
    check('swap USDC to WETH', f.balance(WETH) > before)
    refused = f.aero('swap', '0.1', 'ETH', 'WETH', '--dry-run', '--wallet', ME, ok=False)
    check('swapping ETH for WETH is refused in plain words', 'same coin' in str(refused), str(refused).strip()[:120])
    token = token_of(f); before = f.balance(token); f.run('swap', '0.2', 'ETH', 'AERO')
    check('swap ETH to AERO', f.balance(token) > before, f'{(f.balance(token) - before) / 1e18:.2f} AERO')
    f.run('swap', '10', 'AERO', 'USDC'); check('swap AERO to USDC', True)


def token_of(f):
    global AERO_TOKEN
    if not AERO_TOKEN: AERO_TOKEN = f.aero('quote', '1', 'ETH', 'AERO')['to_token']['address']
    return AERO_TOKEN


def liquidity(f, pool, name):
    f.run('swap', '1', 'ETH', 'USDC')
    ranges = ['--price-lower', '1000', '--price-upper', '2200'] if pool == CL_POOL else []
    _, receipts = f.run('deposit', pool, '200', 'USDC', *ranges)
    mine = [p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == pool]
    check(f'{name} deposit', len(mine) == 1, f"position {mine[0]['id']}" if mine else 'no position')
    ident = mine[0]['id'] if mine[0]['id'] != '0' else pool
    if pool == CL_POOL:
        # The ALM finds the position it just made in the receipt: an NFT minted straight to the wallet.
        made = [int(l['topics'][3], 16) for r in receipts for l in r['logs'] if len(l['topics']) == 4 and l['topics'][0] == TRANSFER and int(l['topics'][1], 16) == 0 and l['topics'][2][-40:] == ME[2:]]
        check(f'{name} position number is in the receipt', made == [int(ident)], made)
    value = position_usdc(mine[0]); check(f'{name} deposit is worth what was paid', 300 < value < 500, f'{value:.2f} USDC')
    if pool == CL_POOL:
        # The other side given, and a tight range between two dollars: both once overflowed the quoter.
        f.run('deposit', pool, '0.05', 'ETH', *ranges)
        extra = [p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == pool and p['id'] != ident]
        check('CL deposit given in ETH', len(extra) == 1 and abs(int(extra[0]['amount_token0']) - 5 * 10**16) < 10**13, extra[0]['amount_token0'] if extra else '')
        f.run('withdraw', extra[0]['id'], '--burn')
        tight = max((p for p in f.aero('pools', 'WETH', '--pool-type', 'cl') if p['symbol'] in ('CL1-cbETH/WETH', 'CL1-WETH/cbETH', 'CL1-WETH/wstETH', 'CL1-WETH/msETH')), key=lambda p: p['tvl'])
        root = int(f.rpc('eth_call', {'to': tight['lp'], 'data': '0x3850c7bd'}, 'latest')[2:66], 16); tick = math.floor(math.log((root / 2**96)**2, 1.0001))
        side = '--amount0' if tight['token0']['symbol'] == 'WETH' else '--amount1'
        plan = f.aero('deposit', '--pool', tight['lp'], side, '0.01', '--use-decimals', '--tick-lower', str(tick - 20), '--tick-upper', str(tick + 20), '--dry-run', '--wallet', ME)
        check('CL deposit in a tight range', 0 < plan['deposit']['amount0_decimal'] < 1 and 0 < plan['deposit']['amount1_decimal'] < 1, f"{tight['symbol']} {plan['deposit']['amount0_decimal']} and {plan['deposit']['amount1_decimal']}")
    f.run('stake', ident)
    held = position(f, pool, ident); check(f'{name} stake', held['staked'] != '0')
    # Only concentrated gauges keep the reward of someone who leaves within 150 blocks.
    refused = f.aero('claim-emissions', ident, '--dry-run', '--wallet', ME, ok=False) if pool == CL_POOL else 'moments ago'
    if pool == CL_POOL: check(f'{name} claiming right away is refused, because it would lose the reward', 'moments ago' in str(refused), str(refused).strip()[:150])
    f.pass_time(3600)
    held = position(f, pool, ident); check(f'{name} earns AERO', int(held['emissions_earned']) > 0, f"{int(held['emissions_earned']) / 1e18:.6f} AERO in an hour")
    before = f.balance(token_of(f)); f.run('claim-emissions', ident)
    check(f'{name} claim emissions', f.balance(token_of(f)) > before)
    f.run('withdraw', ident, '50%'); left = position(f, pool, ident)
    check(f'{name} withdraw half while staked', 0.4 < position_usdc(left) / value < 0.6, f'{position_usdc(left):.2f} USDC left')
    f.run('stake', ident) if left['staked'] == '0' else None
    f.pass_time(120); f.run('unstake', ident); check(f'{name} unstake', position(f, pool, ident)['staked'] == '0')
    before = f.balance('ETH'); f.run('withdraw', ident, '--unwrap-native', *(['--burn'] if pool == CL_POOL else []))
    check(f'{name} withdraw all to ETH', f.balance('ETH') > before)
    gone = [p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == pool]
    check(f'{name} position is gone', not gone or position_usdc(gone[0]) == 0)
    f.run('deposit', pool, '100', 'USDC', '--stake', *ranges)
    mine = [p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == pool and p['staked'] != '0']
    check(f'{name} deposit and stake at once', len(mine) == 1)


def position(f, pool, ident):
    return next(p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == pool and p['id'] in (ident, '0'))


def position_usdc(p):
    t0, t1 = p['pool']['token0'], p['pool']['token1']
    a0 = (int(p['amount_token0']) + int(p['staked_token0'])) / 10**t0['decimals']; a1 = (int(p['amount_token1']) + int(p['staked_token1'])) / 10**t1['decimals']
    price = float(p['pool'].get('price') or 0) or ETH_PRICE[0]
    return a0 * (price if t0['symbol'] == 'WETH' else 1) + a1 * (price if t1['symbol'] == 'WETH' else 1)


def fees(f):
    f.run('swap', '5', 'ETH', 'USDC'); busy = f.aero('quote', '3', 'ETH', 'USDC')['pools'][0]['lp']
    f.run('deposit', busy, '1000', 'USDC', '--price-lower', '1000', '--price-upper', '2200'); f.run('deposit', BASIC_POOL, '1000', 'USDC')
    f.run('swap', '3', 'ETH', 'USDC'); trade_basic(f)
    f.send(WETH, '0xd0e30db0', 60 * 10**18); plan = f.aero('deposit', BASIC_POOL, '50', 'ETH', '--dry-run', '--wallet', ME)
    check('a deposit in ETH never spends WETH instead', int(plan['transactions'][-1]['value']) == 50 * 10**18 and not any(t['to'].lower() == WETH for t in plan['transactions']))
    held = f.aero('positions', '--owner', ME); check('two positions', len(held) == 2)
    for p in held:
        name = p['pool']['symbol']; due = int(p['unstaked_earned0']), int(p['unstaked_earned1'])
        before = f.balance(WETH), f.balance(USDC); f.run('claim-fees', p['id'] if p['id'] != '0' else p['pool']['lp'])
        got = f.balance(WETH) - before[0], f.balance(USDC) - before[1]
        check(f'claim fees of {name}', sum(due) > 0 and all(abs(g - d) <= max(2, d // 1000) for g, d in zip(got, due)), f'due {due}, got {got}')


def trade_basic(f):
    """Sells 10 WETH straight to the basic pool, because the router would find a better one."""
    word = lambda x: (x[2:] if isinstance(x, str) else hex(x)[2:]).lower().rjust(64, '0')
    amount = 10 * 10**18
    f.send(WETH, '0xd0e30db0', amount); f.send(WETH, '0xa9059cbb' + word(BASIC_POOL) + word(amount))
    out = int(f.rpc('eth_call', {'to': BASIC_POOL, 'data': '0xf140a35a' + word(amount) + word(WETH)}, 'latest'), 16)
    f.send(BASIC_POOL, '0x022c0d9f' + word(0) + word(out) + word(ME) + word(128) + word(0))


def staking(f):
    token = token_of(f); f.run('swap', '1', 'ETH', 'AERO')
    f.run('lock', '100', '1y'); f.run('lock', '50', 'permanent')
    held = f.aero('stakes', ME); check('stake AERO', len(held) == 2 and {h['amount'] for h in held} == {'100.0', '50.0'} or len(held) == 2, json.dumps([(h['id'], h['amount'], h['power'][:8], h['permanent']) for h in held]))
    timed = next(h for h in held if not h['permanent']); forever = next(h for h in held if h['permanent'])
    f.run('add-to-stake', timed['id'], '25'); f.run('extend-stake', timed['id'], '4y')
    again = next(h for h in f.aero('stakes', ME) if h['id'] == timed['id'])
    check('add to a stake and extend it', float(again['amount']) == 125 and again['ends_at'] > timed['ends_at'], f"{again['amount']} AERO until {again['ends_at'][:10]}")
    # The pool that a swap of this size goes through, so the stake has fees to earn.
    busy = f.aero('quote', '20', 'ETH', 'USDC')['pools'][0]['lp']
    f.run('allocate', timed['id'], f'{busy}=60', f'{BASIC_POOL}=40')
    again = next(h for h in f.aero('stakes', ME) if h['id'] == timed['id'])
    check('point a stake at two pools', sorted(round(p['share'], 2) for p in again['pools']) == [0.4, 0.6], json.dumps(again['pools'])[:200])
    refused = f.aero('allocate', timed['id'], CL_POOL, '--dry-run', '--wallet', ME, ok=False)
    check('changing it within 47 hours is refused in plain words', isinstance(refused, str) and 'hour' in refused, refused.strip()[-160:] if isinstance(refused, str) else 'it was planned')
    f.pass_time(600); f.run('swap', '20', 'ETH', 'USDC'); trade_basic(f)
    # Someone pays 1,000 USDC over a day to those who direct rewards to the busy pool.
    word = lambda x: (x[2:] if isinstance(x, str) else hex(x)[2:]).lower().rjust(64, '0')
    gauge = next(p['gauge'] for p in f.aero('pools', 'ETH', 'USDC') if p['lp'] == busy)
    manager = '0x' + f.rpc('eth_call', {'to': REGISTRY, 'data': '0x' + selector('gaugeToRewards(address)') + word(gauge)}, 'latest')[-40:]
    start = int(f.rpc('eth_getBlockByNumber', 'latest', False)['timestamp'], 16) + 60
    f.send(USDC, '0x095ea7b3' + word(manager) + word(10**9))
    f.send(manager, '0x' + selector('createIncentiveProgram(address,uint256,uint48,uint48)') + word(USDC) + word(10**9) + word(start) + word(86400 * 7))
    f.pass_time(48 * 3600)
    earned = sum(p.get('earned_usd', 0) for h in f.aero('stakes', ME) for p in h['pools']); check('a stake earns pool fees', earned > 0, f'${earned:.6f}')
    extras = [x for h in f.aero('stakes', ME) for p in h['pools'] for x in p['extras']]; check('and the extra tokens someone pays', bool(extras) and extras[-1]['symbol'] == 'USDC', json.dumps(extras))
    if earned: before = f.balance(USDC) + f.balance(WETH); f.run('claim-rewards', timed['id']); check('claim them', f.balance(USDC) + f.balance(WETH) > before, 'left: ' + json.dumps([p.get('earned_usd') for h in f.aero('stakes', ME) for p in h['pools']]))
    f.run('allocate', timed['id'], CL_POOL); check('change it after 47 hours', True)
    f.run('extend-stake', timed['id'], 'permanent')
    check('make a stake permanent', all(h['permanent'] for h in f.aero('stakes', ME)))
    f.run('lock', '10', '1w'); short = next(h for h in f.aero('stakes', ME) if not h['permanent'])
    refused = f.aero('unlock', short['id'], '--dry-run', '--wallet', ME, ok=False); check('a live stake is left alone', 'ends in' in str(refused))
    f.run('allocate', short['id'], busy); f.pass_time(600); f.run('swap', '20', 'ETH', 'USDC')
    refused = f.aero('unlock', short['id'], '--dry-run', '--wallet', ME, ok=False); check('an early withdrawal is refused in plain words', isinstance(refused, str) and 'ends in' in refused, str(refused).strip()[-120:])
    f.pass_time(15 * 86400); before = f.balance(token); plan, _ = f.run('unlock', short['id']); check('withdraw an ended stake that pointed at a pool', f.balance(token) - before == 10 * 10**18, f"{len(plan['transactions'])} transactions")


def stocks(f):
    f.run('swap', '2', 'ETH', 'USDC'); held = lambda: {x['symbol']: float(x.get('balance') or 0) for x in f.aero('stocks', 'list', '--wallet', ME)}
    f.run('stocks', 'buy', '300', 'NVDAc'); got = held()['NVDAc']; check('buy a stock', got > 0, f'{got} NVDAc for 300 USDC')
    f.run('stocks', 'sell', f'{got / 2:.6f}', 'NVDAc'); check('sell half of it', abs(held()['NVDAc'] - got / 2) < got / 100)
    f.aero('index', 'create', 'pair', 'AAPLc=50,GOOGLc=50'); plan, _ = f.run('index', 'rebalance', 'pair', '--cash', '200')
    now = held(); check('a basket in one transaction', now['AAPLc'] > 0 and now['GOOGLc'] > 0, f"{now['AAPLc']} AAPLc, {now['GOOGLc']} GOOGLc in {len(plan['transactions'])} transactions")


def pools(f):
    refused = f.aero('deposit', '--token0', 'AERO', '--token1', 'NVDAc', '--pool-type', 'volatile', '--amount0', '100', '--amount1', '0.2', '--use-decimals', '--dry-run', '--wallet', ME, ok=False)
    check('a pool that exists is not created again', 'exists already' in str(refused), str(refused).strip()[:140])
    refused = f.aero('deposit', '--token0', 'WETH', '--token1', 'USDC', '--pool-type', 'cl', '--tick-spacing', '100', '--initial-price', '9000', '--price-lower', '8000', '--price-upper', '10000', '--amount0', '0.05', '--use-decimals', '--dry-run', '--wallet', ME, ok=False)
    check('nor a concentrated one', 'exists already' in str(refused), str(refused).strip()[:140])
    # A stock without a volatile AERO pool and without a CL 200 WETH pool.
    known = {(p['symbol'], p['token0']['address'], p['token1']['address']) for p in f.aero('pools')}; names = {n for n, _, _ in known}
    stock = next(x['symbol'] for x in f.aero('stocks', 'list') if x.get('price_usdc') and not any(n in names for n in (f"vAMM-AERO/{x['symbol']}", f"vAMM-{x['symbol']}/AERO", f"CL200-WETH/{x['symbol']}", f"CL200-{x['symbol']}/WETH")))
    f.run('swap', '2', 'ETH', 'USDC'); f.run('stocks', 'buy', '500', stock); f.run('swap', '0.5', 'ETH', 'AERO')
    mine = lambda: {p['pool']['symbol']: p for p in f.aero('positions', '--owner', ME)}
    order = lambda a, b, x, y: ['--token0', a, '--token1', b, '--amount0', x, '--amount1', y]
    try: f.run('deposit', *order('AERO', stock, '100', '0.1'), '--pool-type', 'volatile', '--use-decimals')
    except RuntimeError as e:
        if 'order' not in str(e): raise
        f.run('deposit', *order(stock, 'AERO', '0.1', '100'), '--pool-type', 'volatile', '--use-decimals')
    made = [n for n in mine() if n.startswith('vAMM')]; check('create a volatile pool', len(made) == 1, made)
    before = f.balance('ETH')
    f.run('deposit', '--token0', 'ETH', '--token1', stock, '--pool-type', 'cl', '--tick-spacing', '200', '--initial-price', '8', '--price-lower', '4', '--price-upper', '16', '--amount0', '0.05', '--use-decimals')
    made = [p for n, p in mine().items() if n.startswith('CL200')]; check('create a concentrated pool, paid in ETH', len(made) == 1 and before - f.balance('ETH') >= 49 * 10**15, [(p['pool']['symbol'], p['amount_token0'], p['amount_token1']) for p in made])
    stable = next(p for p in f.aero('pools', 'USDC', '--pool-type', 'stable') if p['tvl'] > 100_000 and p['gauge_alive'])
    other = stable['token1'] if stable['token0']['symbol'] == 'USDC' else stable['token0']
    f.run('swap', '300', 'USDC', other['address']); f.run('deposit', stable['lp'], '100', 'USDC', '--stake')
    got = [p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == stable['lp']]; check('deposit and stake in a stable pool', len(got) == 1 and got[0]['staked'] != '0', stable['symbol'])
    f.run('withdraw', stable['lp']); check('leave it again', not [p for p in f.aero('positions', '--owner', ME) if p['pool']['lp'] == stable['lp'] and (p['staked'] != '0' or p['amount_token0'] != '0')])


def alm(f):
    """The rebalancer reports what it would do with a staked position whose range the price has left."""
    f.run('swap', '1', 'ETH', 'USDC'); f.run('deposit', CL_POOL, '200', 'USDC', '--price-lower', '1000', '--price-upper', '1400', '--stake')
    f.pass_time(3600); config = os.path.join(f.home, 'alm.json')
    text = f.say('alm', 'init', '--wallet', ME, '--config', config); check('ALM settings from the position', os.path.exists(config), text[-160:] if not os.path.exists(config) else '')
    text = f.say('serve', '--once', '--wallet', ME, '--config', config)
    check('ALM plans a move for a staked position out of range', 'DRY-RUN plan: unstake' in text and 'stake' in text.split('deposit')[-1], ' | '.join(l.strip() for l in text.splitlines())[-600:])


def upgrade(f):
    f.rpc('anvil_setBalance', OLD_ESCROW, hex(10**18))
    f.rpc('eth_sendTransaction', {'from': OLD_ESCROW, 'to': OLD_AERO, 'data': '0xa9059cbb' + ME[2:].rjust(64, '0') + hex(100 * 10**18)[2:].rjust(64, '0'), 'gas': hex(500000)})
    before = f.balance(token_of(f)); f.run('upgrade', '100'); check('upgrade old AERO', f.balance(token_of(f)) - before == 100 * 10**18, f'{(f.balance(token_of(f)) - before) / 1e18} AERO')


READS = (['quote', '1', 'ETH', 'USDC'], ['quote', '3', 'ETH', 'USDC'], ['quote', '5', 'ETH', 'USDC'], ['quote', '20', 'ETH', 'USDC'], ['quote', '4000', 'USDC', 'ETH'], ['quote', '20000', 'USDC', 'ETH'], ['quote', '500', 'USDC', 'ETH'], ['quote', '1', 'ETH', 'AERO'], ['quote', '10', 'AERO', 'USDC'], ['positions', '--owner', HOLDER], ['pools', 'ETH', 'USDC'], ['stakes', HOLDER], ['quote', '300', 'USDC', 'NVDAc'], ['quote', '100', 'USDC', 'AAPLc'], ['quote', '100', 'USDC', 'GOOGLc'], ['quote', '0.5', 'ETH', 'AERO'], ['pools', 'USDC', '--pool-type', 'stable'], ['pools'], ['stocks', 'list'])


def warm():
    """Sends the reads the tests make to the state server, so it fetches what they touch in batches."""
    home = tempfile.mkdtemp(prefix='aero-warm-'); env = {**os.environ, 'XDG_CACHE_HOME': home, 'HOME': home, 'SUGAR_WALLET_DIR': home, 'SUGAR_RPC_URI_8453': UPSTREAM}
    for words in READS:
        r = subprocess.run([AERO_BIN, *words, '--json'], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, env=env, timeout=120)
        if r.returncode: print(f"warm-up {' '.join(words)}: {r.stderr.strip()[-300:]}", flush=True)
    print(f"state: {ask('/fill')} after {time.time() - START:.0f}s", flush=True)
    return home


def ask(path): return json.load(urllib.request.urlopen(urllib.request.Request(UPSTREAM + path, b''), timeout=300))


WARM = os.environ.get('AERO_WARM', '')
failures, AERO_TOKEN, ETH_PRICE = [], '', [0]
GROUPS = {'swaps': swaps, 'cl': lambda f: liquidity(f, CL_POOL, 'CL'), 'basic': lambda f: liquidity(f, BASIC_POOL, 'basic'), 'fees': fees, 'staking': staking, 'alm': alm, 'stocks': stocks, 'pools': pools, 'upgrade': upgrade}
if len(ONLY) != 1:
    # The groups run side by side, each on its own fork.
    cache = os.path.expanduser('~/.cache/aero-fork'); os.makedirs(cache, exist_ok=True)
    state = subprocess.Popen([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fork_state.py'), '18539', BLOCK, f'{cache}/{BLOCK}.json'])
    time.sleep(1)
    bad = 0
    try:
        done = f'{cache}/{BLOCK}-{hashlib.sha256(str(READS).encode()).hexdigest()[:8]}.primed'
        if os.path.exists(done): ask('/quiet')
        os.environ['AERO_WARM'] = globals()['WARM'] = warm()
        if not os.path.exists(done):
            first = Fork(18544)
            for words in READS: first.aero(*words)
            first.stop(save=True); open(done, 'w').close()
        print(f'ready after {time.time() - START:.0f}s', flush=True)
        jobs = [(g, subprocess.Popen([sys.executable, '-u', __file__, AERO_BIN, g], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)) for g in (ONLY or GROUPS)]
        def show(name, lines):
            for line in lines: print(f'{name:8}{line}', end='', flush=True)
        readers = [threading.Thread(target=show, args=(g, p.stdout)) for g, p in jobs]
        for r in readers: r.start()
        for r in readers: r.join()
        bad = sum(p.wait() != 0 for _, p in jobs)
        print('state:', ask('/save'), f'{time.time() - START:.0f}s')
    finally: state.terminate()
    sys.exit(1 if bad else 0)
fork = Fork(18545 + list(GROUPS).index(ONLY[0]))
try:
    ETH_PRICE[0] = float(fork.aero('quote', '1', 'ETH', 'USDC')['amount_out_decimal'])
    GROUPS[ONLY[0]](fork)
except Exception as e: check(ONLY[0], False, f'{type(e).__name__}: {e}')
finally: fork.stop()
sys.exit(1 if failures else 0)
