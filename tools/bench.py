#!/usr/bin/env python3
"""Benchmarks the TypeScript and Blood CLIs on recorded chain answers.

usage: bench.py <startup|commands|memory|size|build|lines|live> <out.json>

Run one section at a time on a quiet machine. Environment:
  TS_PACKAGE  the TypeScript package         TS_DIST  its built CLI
  AERO        the Blood binary               PROXY / PROXY_OCT  tools/proxy.ts in replay mode
"""
import json, os, re, shutil, statistics as st, subprocess, sys, tempfile, time
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
TS, AERO, DIST = Path(os.environ['TS_PACKAGE']), os.environ['AERO'], os.environ.get('TS_DIST', '')
PROXY, OCT = os.environ.get('PROXY', 'http://127.0.0.1:8597'), os.environ.get('PROXY_OCT', 'http://127.0.0.1:8596')
VERSIONS = {'TypeScript': ['bun', str(TS / 'src/cli.ts')], **({'TypeScript, built': ['bun', DIST]} if DIST else {}), 'Blood': [AERO]}
A = '0x1111111111111111111111111111111111111111'
DEC = {
    'quote': ['quote', '--from-token', 'ETH', '--to-token', 'USDC', '--amount', '0.1', '--use-decimals'],
    'swap plan': ['swap', '--wallet', A, '--from-token', 'USDC', '--to-token', 'AERO', '--amount', '25', '--use-decimals'],
    'pools': ['pools', '--full', '--limit', '20'],
    'deposit plan': ['deposit', '--wallet', A, '--use-decimals', '--pool', '0xb2cc224c1c9feE385f8ad6a55b4d94E92359DC59', '--amount1', '100', '--price-lower', '1500', '--price-upper', '3000', '--slippage', '0.03'],
    'stocks': ['stocks', 'list'],
}
OCTOBER = {'positions': ['positions', '--owner', '0xb093da272a66d47b7445ca389cebdc6d3ac7753d'], 'latest epochs': ['epochs-latest']}
COMMANDS = {**{k: (v, PROXY) for k, v in DEC.items()}, **{k: (v, OCT) for k, v in OCTOBER.items()}}

def env(home, proxy):
    e = {'PATH': os.environ['PATH'], 'HOME': home, 'TZ': 'UTC'}
    for c in ('10', '8453'): e[f'SUGAR_RPC_URI_{c}'] = f'{proxy}/{c}'
    return e
def once(argv, e):
    t = time.perf_counter()
    p = subprocess.run(argv, env=e, stdout=subprocess.PIPE, stderr=subprocess.PIPE, stdin=subprocess.DEVNULL)
    return time.perf_counter() - t, p.returncode, len(p.stdout)
def spread(xs):
    xs = sorted(xs)
    return {'runs': len(xs), 'median': st.median(xs), 'min': xs[0], 'max': xs[-1], 'stdev': st.stdev(xs) if len(xs) > 1 else 0}
def interleave(cases, runs, warm=1):
    """Alternates versions, so a slow moment on the machine hits all of them."""
    home, got = tempfile.mkdtemp(), {}
    for name, (args, proxy, use) in cases.items():
        for k in range(runs + warm):
            for v in use:
                s, code, size = once(VERSIONS[v] + args, env(home, proxy))
                if code: sys.exit(f'{v} {name}: exit {code}')
                if k >= warm: got.setdefault(name, {}).setdefault(v, []).append(s)
    shutil.rmtree(home, ignore_errors=True)
    return {n: {v: spread(x) for v, x in g.items()} for n, g in got.items()}
def peak(argv, e):
    p = subprocess.run(['/usr/bin/time', '-f', '%M', *argv], env=e, capture_output=True, text=True, stdin=subprocess.DEVNULL)
    return int(p.stderr.strip().splitlines()[-1]) / 1024
def du(p): return int(subprocess.run(['du', '-sbL', str(p)], capture_output=True, text=True).stdout.split()[0])
def count(files):
    code = comments = 0
    for f in files:
        block = False
        for l in open(f, errors='replace'):
            t = l.strip()
            if not t: continue
            if block: comments += 1; block = '*/' not in t; continue
            if t.startswith('/*'): comments += 1; block = '*/' not in t; continue
            if t.startswith('//'): comments += 1
            else: code += 1
    return {'files': len(files), 'code': code, 'comments': comments}

section, out = sys.argv[1], sys.argv[2]
load = os.getloadavg()[0]
if load > 0.7 and section not in ('size', 'lines') and '--busy' not in sys.argv: sys.exit(f'the machine is busy (load {load})')
both = list(VERSIONS)
if section == 'startup': r = interleave({'--version': (['--version'], PROXY, both), 'guide': (['guide', 'swap'], PROXY, both), 'swap --help': (['swap', '--help'], PROXY, both)}, 30)
elif section == 'commands':
    pick = [a for a in sys.argv[3:] if a in COMMANDS] or list(COMMANDS)
    r = interleave({k: (*COMMANDS[k], ['TypeScript', 'Blood']) for k in pick}, 10)
elif section == 'memory':
    home = tempfile.mkdtemp()
    r = {n: {v: spread([peak(VERSIONS[v] + a, env(home, p)) for _ in range(5)]) for v in ('TypeScript', 'Blood')} for n, (a, p) in {'--version': (['--version'], PROXY), **COMMANDS}.items()}
elif section == 'build':
    # Blood: a fresh clone with its dependencies already fetched, then again after one changed line.
    # TypeScript: bundling, and the type check that Blood's build includes.
    clone, blood, r = Path(tempfile.mkdtemp()) / 'aero', {}, {}
    timed = lambda argv, cwd: (lambda t: (subprocess.run(argv, cwd=cwd, check=True, capture_output=True), time.perf_counter() - t)[1])(time.perf_counter())
    for k in range(3):
        shutil.rmtree(clone, ignore_errors=True)
        subprocess.run(['git', 'clone', '-q', str(ROOT), str(clone)], check=True)
        blood.setdefault('release build, fresh clone', []).append(timed(['blood', 'build', '-o', 'aero'], clone))
        blood.setdefault('first check, fresh clone', []).append(timed(['blood', 'check'], clone))
        timed(['blood', 'build', '--dev', '-o', 'aero-dev'], clone)
        for name, args in (('release build, one line changed', ['blood', 'build', '-o', 'aero']), ('dev build, one line changed', ['blood', 'build', '--dev', '-o', 'aero-dev']), ('check, one line changed', ['blood', 'check'])):
            f = clone / 'src/cli_tree.blood'
            f.write_text(f.read_text().replace('VERSION: str = "0.1.', 'VERSION: str = "0.1.1', 1))
            blood.setdefault(name, []).append(timed(args, clone))
        r.setdefault('TypeScript', {}).setdefault('bundle', []).append(timed(['bun', 'scripts/build-cli.ts', str(clone.parent / 'dist')], TS))
        r['TypeScript'].setdefault('type check', []).append(timed(['bun', 'run', 'typecheck'], TS))
    shutil.rmtree(clone.parent, ignore_errors=True)
    r = {'Blood': {k: spread(v) for k, v in blood.items()}, 'TypeScript': {k: spread(v) for k, v in r['TypeScript'].items()}}
elif section == 'live':
    e = {'PATH': os.environ['PATH'], 'HOME': tempfile.mkdtemp()}
    r = {}
    for k in range(5):
        for v in ('TypeScript', 'Blood'):
            s, code, _ = once(VERSIONS[v] + ['pools', '--limit', '1'], e)
            r.setdefault(v, []).append(s if code == 0 else None)
            time.sleep(1)
    r = {'pools --limit 1, public RPC': {v: {'seconds': x} for v, x in r.items()}}
elif section == 'lines':
    skip = lambda f: any(s in f.name for s in ('.test.', 'test-support', '_tests')) or f.name in ('bip39_words.blood', 'guides.blood', 'wallet_page.blood', 'browser-wallet-client.ts')
    ts, bl = [f for x in ('*.ts', '*.tsx') for f in (TS / 'src').rglob(x)], list((ROOT / 'src').glob('*.blood'))
    r = {'TypeScript': {'code': count([f for f in ts if not skip(f)]), 'tests': count([f for f in ts if '.test.' in f.name])}, 'Blood': {'code': count([f for f in bl if not skip(f)]), 'tests': count([f for f in bl if '_tests' in f.name])}}
elif section == 'size':
    r = {'Blood binary': os.path.getsize(AERO), 'Bun runtime': os.path.getsize(os.path.realpath(shutil.which('bun')))}
    if DIST: r['TypeScript built CLI folder'] = du(Path(DIST).parent)
    if os.environ.get('TS_INSTALL'): r['TypeScript production node_modules'] = du(Path(os.environ['TS_INSTALL']) / 'node_modules')
else: sys.exit(__doc__)
json.dump(r, open(out, 'w'), indent=1)
print(json.dumps(r, indent=1)[:3500])
