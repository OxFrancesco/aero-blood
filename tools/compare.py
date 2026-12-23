#!/usr/bin/env python3
"""Runs the same commands through the TypeScript and Blood CLIs and compares them exactly.

usage: compare.py <corpus.json> [--jobs N] [--only TEXT] [--show N]

Both see the same chain answers (tools/proxy.ts), the same clock (libfaketime) and an empty home.
Every difference in stdout, stderr or exit code is reported.
"""
import json, os, re, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TS = Path(os.environ.get('TS_PACKAGE', ROOT.parent / 'ref/BeeGreat-fix/packages/sugar')) / 'src/cli.ts'
BLOOD = Path(os.environ.get('AERO', ROOT / 'aero'))
PROXY = os.environ.get('PROXY', 'http://127.0.0.1:8599')
# Match the recording's day, so epochs and deadlines are the ones the chain answers belong to.
CLOCK = os.environ.get('CLOCK', '2026-12-23 02:00:00')
FAKETIME = '/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1'

def run(argv, case, home):
    env = {'PATH': os.environ['PATH'], 'HOME': home, 'TZ': 'UTC', 'AERO_INDEX_DIR': f'{home}/indices', 'SUGAR_WALLET_DIR': f'{home}/wallet'}
    for chain in ('10', '130', '1135', '8453', '42220'):
        env[f'SUGAR_RPC_URI_{chain}'] = f'{PROXY}/{chain}'
    if 'SUGAR_QUOTE_CALL_BYTES' in os.environ: env['SUGAR_QUOTE_CALL_BYTES'] = os.environ['SUGAR_QUOTE_CALL_BYTES']
    env.update(case.get('env', {}))
    if case.get('clock', True):
        # Time passes at a thousandth of its speed, so both versions build the same deadlines.
        env.update({'LD_PRELOAD': FAKETIME, 'FAKETIME': f'@{CLOCK} x0.001', 'DONT_FAKE_MONOTONIC': '1'})
    out = []
    for step in case['steps']:
        p = subprocess.run(argv + [a.replace('HOME/', f'{home}/') for a in step], env=env, capture_output=True, text=True, timeout=110, stdin=subprocess.DEVNULL)
        # Log lines carry milliseconds, which depend on how fast each version runs.
        out.append((p.returncode, re.sub(r'(?m)^(\S+T[\d:]+)\.\d{3}Z ', r'\1Z ', p.stdout), p.stderr))
    return out

def one(case):
    results = []
    # The same home path is used in turn, because some messages contain it.
    home = tempfile.mkdtemp(prefix='aero-cmp-')
    for argv in (['bun', str(TS)], [str(BLOOD)]):
        shutil.rmtree(home, ignore_errors=True)
        for name, text in {'': None, **case.get('files', {})}.items():
            path = Path(home) / name
            if text is None: path.mkdir(parents=True, exist_ok=True)
            else: path.parent.mkdir(parents=True, exist_ok=True); path.write_text(text)
        try: results.append(run(argv, case, home))
        except subprocess.TimeoutExpired: results.append([('timeout', '', '')])
    shutil.rmtree(home, ignore_errors=True)
    return case, results

def main():
    args = sys.argv[1:]
    opt = lambda n, d: args[args.index(n) + 1] if n in args else d
    cases = json.load(open(args[0]))
    only = opt('--only', None)
    if only: cases = [c for c in cases if only in json.dumps(c)]
    show = int(opt('--show', 6))
    same = failed = own = 0
    with ThreadPoolExecutor(int(opt('--jobs', 3))) as pool:
        for case, (ts, blood) in pool.map(one, cases):
            if ts == blood and 'timeout' not in [r[0] for r in ts]: same += 1; continue
            # Help, errors, guides and completions are this CLI's own text. Exit codes still match.
            if 'differs' in case and [r[0] for r in ts] == [r[0] for r in blood]: own += 1; continue
            failed += 1
            if failed > show: continue
            print('DIFF', ' && '.join(' '.join(s) for s in case['steps'])[:200])
            for a, b in zip(ts, blood):
                for name, x, y in zip(('exit', 'stdout', 'stderr'), a, b):
                    if x == y: continue
                    if name == 'exit': print(f'   exit ts={x} blood={y}'); continue
                    la, lb = x.split('\n'), y.split('\n')
                    k = next((i for i, (p, q) in enumerate(zip(la, lb)) if p != q), min(len(la), len(lb)))
                    print(f'   {name} line {k + 1}: ts    {la[k][:170] if k < len(la) else "<end>"!r}')
                    print(f'   {" " * len(name)}      {" " * len(str(k + 1))}  blood {lb[k][:170] if k < len(lb) else "<end>"!r}')
    print(f'{same} identical, {own} with their own text and the same exit code, {failed} different, {len(cases)} cases')
    sys.exit(1 if failed else 0)

main()
