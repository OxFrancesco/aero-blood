#!/usr/bin/env python3
"""Compares the official JavaScript SDK with our Blood and TypeScript SDKs on the same recorded chain answers.

usage: run.py <section> <out.json>
  fresh    a new process per call, no network delay
  delay    a new process per call, each HTTP answer 50 ms late
  warm     repeated calls in one process, every list read again each time
  encode   swap calldata from a quote that's already there
  traffic  HTTP requests, contract calls and bytes of one call
  results  the answers themselves, for comparing
  live     public endpoints, successes and failures
Environment: W (the folder with official/, sugar/, sugar_driver.ts and ws/bench-blood), REC (recorded answers).
Every section but `live` starts tools/proxy.ts in replay mode and fails if an answer wasn't recorded.
"""
import atexit, json, os, statistics as st, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path
HERE = Path(__file__).resolve().parent
W, REC = Path(os.environ['W']), os.environ.get('REC', '')
USDC = 'USDC:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913:6'
AERO = 'AERO:0x940181a94A35A4569E4529A3CDfB74e38FD98631:18'
BRETT = 'BRETT:0x532f27101965dd16442E59d40670FaF5eBB142E4:18'
MORPHO = 'MORPHO:0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842:18'
PAIRS = {'0.1 ETH to USDC': ['ETH', USDC, str(10**17)], '250 USDC to AERO': [USDC, AERO, '250000000'],
         '1000 AERO to ETH': [AERO, 'ETH', str(10**21)], '10000 BRETT to MORPHO': [BRETT, MORPHO, str(10**22)]}
OPS = {'list tokens': ['tokens', '-', '-', '-'], **{f'quote {k}': ['quote', *v] for k, v in PAIRS.items()}, **{f'swap {k}': ['swap', *v] for k, v in PAIRS.items()}}
VERSIONS = {
    'official, Node': (['node', 'official.mjs'], W / 'official', {}),
    'official parts, vetted routes, Node': (['node', 'official.mjs'], W / 'official', {}),
    'official, Bun': (['bun', 'official.mjs'], W / 'official', {}),
    'our TypeScript, Bun': (['bun', str(W / 'sugar_driver.ts')], W, {}),
    'Blood': ([str(W / 'ws/bench-blood')], W, {}),
    'Blood, every route': ([str(W / 'ws/bench-blood')], W, {'SUGAR_QUOTE_MAX_PATHS': '100000'}),
    'Blood, its own endpoints': ([str(W / 'ws/bench-blood')], W, {}),
    'Blood, saved lists': ([str(W / 'ws/bench-blood')], W, {'CACHED': '1'}),
}
# Blood's own route limit is 3000. `every route` lifts it, which makes its routes the same set as `vetted`.
MAIN = ['official, Node', 'official parts, vetted routes, Node', 'our TypeScript, Bun', 'Blood', 'Blood, every route', 'Blood, saved lists']
section, out = sys.argv[1], sys.argv[2]
only = [a for a in sys.argv[3:] if not a.startswith('--')]
load = os.getloadavg()[0]
if load > 0.7: sys.exit(f'the machine is busy (load {load})')
CACHE = tempfile.mkdtemp()

class Proxy:
    def __init__(s, port, latency):
        s.port = port
        s.p = subprocess.Popen(['bun', str(HERE.parent / 'proxy.ts'), 'replay', REC, str(port)], env={**os.environ, 'LATENCY_MS': str(latency)}, stdout=subprocess.PIPE)
        atexit.register(s.p.kill)
        if b'replay on' not in s.p.stdout.readline(): sys.exit(f'the proxy did not start on {port}')
        s.url = f'http://127.0.0.1:{port}/8453'
    def stats(s): return json.load(urllib.request.urlopen(f'http://127.0.0.1:{s.port}/stats'))
    def cpu(s):
        f = open(f'/proc/{s.p.pid}/stat').read().rsplit(')', 1)[1].split()
        return (int(f[11]) + int(f[12])) / os.sysconf('SC_CLK_TCK')
    def close(s): s.p.kill(); s.p.wait()

def call(version, op, url, repeats=1):
    argv, cwd, extra = VERSIONS[version]
    if version.startswith('official parts'): op = ['vetted', *op[1:]]
    e = {'PATH': os.environ['PATH'], 'HOME': CACHE, 'TS_PACKAGE': str(W / 'sugar'), **extra}
    if url: e.update(RPC=url, SUGAR_RPC_URI_8453=url)
    with tempfile.TemporaryFile() as so, tempfile.TemporaryFile() as se:
        t = time.perf_counter()
        p = subprocess.Popen([*argv, *op, str(repeats)], cwd=cwd, env=e, stdout=so, stderr=se, stdin=subprocess.DEVNULL)
        _, status, use = os.wait4(p.pid, 0)
        wall = time.perf_counter() - t
        p.returncode = os.waitstatus_to_exitcode(status)
        so.seek(0); se.seek(0)
        text, err = so.read().decode(), se.read().decode()
    answer = json.loads(text) if p.returncode == 0 and text else None
    return {'wall': wall, 'cpu': use.ru_utime + use.ru_stime, 'rss_mb': use.ru_maxrss / 1024, 'answer': answer, 'error': None if answer and answer['result'] else (next((l.strip()[:200] for l in err.splitlines() if 'rror:' in l or l.startswith('RPC ')), err[-200:]) or 'no result')}

def spread(xs):
    xs = sorted(xs)
    return {'runs': len(xs), 'median': st.median(xs), 'min': xs[0], 'max': xs[-1], 'stdev': st.stdev(xs) if len(xs) > 1 else 0}
def cases(ops, versions):
    for n in ops:
        for v in versions:
            # The route limit and the saved pool list only touch quotes; the token list has no routes.
            if n == 'list tokens' and v in ('Blood, every route', 'official parts, vetted routes, Node'): continue
            if not n.startswith('quote') and v.startswith('official parts'): continue
            if v == 'official, Bun' and n not in ('list tokens', 'quote 0.1 ETH to USDC'): continue
            if not only or n in only: yield n, v
def checked(r, proxy, n, v):
    if r['error']: sys.exit(f'{v}, {n}: {r["error"]}')
    s = proxy.stats()
    if s['misses']: sys.exit(f'{v}, {n}: {s["misses"]} answers were not recorded')
    return s

# 1000 AERO to ETH behaves like the other long searches, so it's only in the traffic and results sections.
QUOTES = ['list tokens', *[f'quote {k}' for k in PAIRS if k != '1000 AERO to ETH']]
r = {}
if section in ('fresh', 'delay'):
    proxy = Proxy(8701, 50 if section == 'delay' else 0)
    todo = list(cases(QUOTES if section == 'delay' else [*QUOTES, 'swap 0.1 ETH to USDC'], MAIN + (['official, Bun'] if section == 'fresh' else [])))
    # The first round fills the saved lists and the file cache, and isn't counted.
    for k in range(11):
        for n, v in todo:
            before = proxy.cpu()
            x = call(v, OPS[n], proxy.url)
            checked(x, proxy, n, v)
            x['proxy_cpu'] = proxy.cpu() - before
            if k: r.setdefault(n, {}).setdefault(v, []).append(x)
    r = {n: {v: {m: spread([x[m] for x in xs]) for m in ('wall', 'cpu', 'rss_mb', 'proxy_cpu')} for v, xs in g.items()} for n, g in r.items()}
    proxy.close()
elif section == 'warm':
    proxy = Proxy(8701, 0)
    for n, v in cases(QUOTES, [m for m in MAIN]):
        x = call(v, OPS[n], proxy.url, 11)
        checked(x, proxy, n, v)
        # The first call includes just-in-time compilation and connection set-up.
        r.setdefault(n, {})[v] = {'first_ms': x['answer']['ms'][0], 'ms': spread(x['answer']['ms'][1:])}
    proxy.close()
elif section == 'encode':
    proxy = Proxy(8701, 0)
    for k in range(3):
        for v in ('official, Node', 'our TypeScript, Bun', 'Blood'):
            x = call(v, ['encode', *PAIRS['0.1 ETH to USDC']], proxy.url, 2000)
            checked(x, proxy, 'encode', v)
            r.setdefault('calldata, 0.1 ETH to USDC', {}).setdefault(v, []).extend(x['answer']['ms'][1000:])
    r = {n: {v: {'ms': spread(xs)} for v, xs in g.items()} for n, g in r.items()}
    proxy.close()
elif section in ('traffic', 'results'):
    proxy = Proxy(8701, 0)
    for n, v in cases(OPS, [m for m in MAIN if section == 'traffic' or m != 'Blood, saved lists']):
        if v == 'Blood, saved lists': call(v, OPS[n], proxy.url); proxy.stats()
        x = call(v, OPS[n], proxy.url)
        s = checked(x, proxy, n, v)
        r.setdefault(n, {})[v] = s if section == 'traffic' else x['answer']['result']
    proxy.close()
elif section == 'live':
    url = os.environ.get('LIVE_URL', 'https://mainnet.base.org')
    # The order rotates and there's a pause after each call, so that nobody always runs right after the heaviest one.
    order = ['official, Node', 'our TypeScript, Bun', 'Blood', 'Blood, saved lists', 'Blood, its own endpoints']
    for k in range(5):
        for v in order[k:] + order[:k]:
            for n in only or ['quote 0.1 ETH to USDC']:
                time.sleep(10)
                # Without a chosen endpoint, Blood starts at its default one and falls back to three others.
                x = call(v, OPS[n], '' if v.endswith('own endpoints') else url)
                r.setdefault(f'{n}, {url}', {}).setdefault(v, []).append({'seconds': round(x['wall'], 2), 'ok': not x['error'], 'out': x['answer']['result'].get('out') if not x['error'] else None, 'error': x['error']})
else: sys.exit(__doc__)
versions = {'node': subprocess.run(['node', '-v'], capture_output=True, text=True).stdout.strip(), 'bun': subprocess.run(['bun', '-v'], capture_output=True, text=True).stdout.strip()}
json.dump({'section': section, 'date': time.strftime('%Y-%m-%d'), 'versions': versions, 'cores': os.cpu_count(), 'data': r}, open(out, 'w'), indent=1)
print(section, 'done')
