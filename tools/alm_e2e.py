#!/usr/bin/env python3
"""Runs the ALM of both CLIs, with --execute, against local stub chains and compares everything.

usage: alm_e2e.py --sign [--only TEXT] [--shard I/N] [--verbose]

Shards use separate ports, so they can run at the same time.
Each CLI gets its own tools/alm_stub.ts, the same clock and the same throwaway wallet. Output, exit
codes, sent transactions, saved state and journals must match. The ALM only runs on real chains, so
these transactions are signed for Base with a public test phrase and handed to a stub. `--sign` says
you accept that; nothing reaches a network. Random ids are numbered in order.
"""
import json, os, pty, re, select, shutil, subprocess, sys, tempfile, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PACKAGE = Path(os.environ.get('TS_PACKAGE', ROOT.parent / 'ref/BeeGreat-fix/packages/sugar'))
BLOOD = Path(os.environ.get('AERO', ROOT / 'aero'))
FAKETIME = '/usr/lib/x86_64-linux-gnu/faketime/libfaketime.so.1'
POOL = '0xB5F0b4aE66C14F7EFaA9aA1468E8FC536A3E288c'
WALLET = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266'
# "test test ... junk", sealed by the TypeScript CLI. Never fund it.
SEALED = '{"version":1,"kind":"mnemonic","address":"0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266","sealed":{"v":1,"kdf":"scrypt","n":32768,"r":8,"p":1,"salt":"s8ioT7dG+J+VwYOUqyIMWw==","iv":"AOtg7PecgzdK63sU","tag":"87ZOkxCBam5tFSEgyAA8/w==","ciphertext":"TfXrjfYxGRUpOKuiZDA3lbcVQQJrU+fTNSFId47Tte3h1gL9R6Vu0CUsv2AMGO+mUna53T88c5a+AVQ="}}'
OUT = 69112  # The recorded position covers [68200, 69400).
GO = ['serve', '--once', '--execute']
E18 = 10**18

def config(**extra): return {'version': 1, 'positions': [{'pool': POOL, 'tickNeighborhood': 300, **extra}]}

CASES = [
    {'name': 'rebalance with every phase', 'chain': {'tick': OUT, 'staked': True, 'gauge': True, 'earned': str(5 * E18)}, 'config': config(), 'steps': [GO, GO, ['alm', 'status']], 'sent': True},
    {'name': 'rebalance an unstaked position', 'chain': {'tick': OUT}, 'config': config(), 'steps': [GO], 'sent': True},
    {'name': 'lazy move downward', 'chain': {'tick': 67500}, 'config': config(strategy='lazy-syncing', tickNeighborhood=0), 'steps': [GO], 'sent': True},
    {'name': 'compound', 'chain': {'tick': 68800, 'staked': True, 'gauge': True, 'earned': str(5 * E18)}, 'config': config(), 'steps': [GO, GO], 'sent': True},
    {'name': 'compound blocked by the average price', 'chain': {'tick': 68800, 'twap': 67000, 'staked': True, 'gauge': True, 'earned': str(5 * E18)}, 'config': config(), 'steps': [GO]},
    {'name': 'rebalance blocked by the average price', 'chain': {'tick': OUT, 'twap': 67000}, 'config': config(), 'steps': [GO]},
    {'name': 'no average price yet', 'chain': {'tick': OUT, 'twap': None}, 'config': config(), 'steps': [GO]},
    {'name': 'RPC without simulation', 'chain': {'tick': OUT, 'simulate': 'missing'}, 'config': config(), 'steps': [GO], 'loose': 'simulateV1'},
    {'name': 'RPC without simulation, allowed', 'chain': {'tick': OUT, 'simulate': 'missing'}, 'config': config(), 'steps': [GO + ['--allow-unsimulated']], 'sent': True, 'loose': 'not simulated'},
    {'name': 'simulation reverts', 'chain': {'tick': OUT, 'simulate': 'revert'}, 'config': config(), 'steps': [GO], 'loose': 'simulation reverted'},
    {'name': 'wrong chain', 'chain': {'tick': OUT, 'chainId': 10}, 'config': config(), 'steps': [GO]},
    {'name': 'withdrawal reverts, then recovery', 'chain': {'tick': OUT, 'revertAt': 0}, 'config': config(), 'sent': True,
     'steps': [GO, GO, ['serve', '--once'], ['alm', 'status'], ['alm', 'recover', '--id', '$CYCLE'], ['alm', 'resolve', '--id', '$CYCLE', '--note', 'checked'], {'pty': ['alm', 'resolve', '--id', '$CYCLE', '--note', 'checked'], 'answer': b'n'}, {'pty': ['alm', 'resolve', '--id', '$CYCLE', '--note', 'checked'], 'answer': b'y'}, ['alm', 'status']]},
    {'name': 'dry runs', 'chain': {'tick': OUT, 'staked': True, 'gauge': True, 'symbol': '411b5b32'}, 'config': {**config(), 'telegram': True}, 'steps': [['serve', '--once'], ['alm', 'status']]},
    {'name': 'dry-run compound', 'chain': {'tick': 68800, 'staked': True, 'gauge': True, 'earned': str(5 * E18)}, 'config': config(), 'steps': [['serve', '--once'], ['alm', 'status']]},
]

def post(port, path, data=None):
    request = urllib.request.Request(f'http://127.0.0.1:{port}{path}', data=None if data is None else json.dumps(data).encode())
    with urllib.request.urlopen(request, timeout=20) as reply: return reply.read().decode()

def run_pty(argv, env, answer):
    """Runs a command on a terminal and answers its confirmation."""
    pid, fd = pty.fork()
    if pid == 0: os.execvpe(argv[0], argv, env)
    seen, sent, end = b'', False, time.time() + 60
    while time.time() < end:
        if not select.select([fd], [], [], 1)[0]: continue
        try: chunk = os.read(fd, 65536)
        except OSError: break
        if not chunk: break
        seen += chunk
        if not sent and b'permits future ALM cycles' in seen:
            time.sleep(0.3); os.write(fd, answer + b'\r'); sent = True
    return os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]), sent, seen.decode(errors='replace')

def play(argv, port, case):
    home = tempfile.mkdtemp(prefix='aero-alm-e2e-')
    wallet = Path(home) / 'wallet'
    wallet.mkdir(mode=0o700)
    (wallet / 'wallet.enc').write_text(__import__('base64').b64encode(SEALED.encode()).decode())
    (wallet / 'alm.json').write_text(json.dumps(case['config']))
    tools = Path(home) / 'bin'
    tools.mkdir()
    # Stands in for the Telegram command and keeps what it was given.
    (tools / 'buddytg').write_text(f'#!/bin/sh\nprintf "%s\\n" "$@" >> {home}/telegram\n')
    (tools / 'buddytg').chmod(0o755)
    env = {'PATH': f'{tools}:{os.environ["PATH"]}', 'HOME': home, 'TZ': 'UTC', 'SUGAR_WALLET_DIR': str(wallet), 'SUGAR_WALLET_PASSPHRASE': 'correct horse', 'SUGAR_RPC_URI_8453': f'http://127.0.0.1:{port}/secret-key',
           'LD_PRELOAD': FAKETIME, 'DONT_FAKE_MONOTONIC': '1', 'TERM': 'xterm'}
    post(port, '/reset', case['chain'])
    out = []
    state = wallet / 'alm-state.json'
    for minute, step in enumerate(case['steps']):
        # Each command starts a little later than the last, and time then nearly stands still.
        env['FAKETIME'] = f'@2026-12-23 02:{minute * 5:02}:{30 if minute else 0} x0.001'
        cycles = re.findall(r'"id": "([^"]+)"', state.read_text()) if state.exists() else []
        fill = lambda args: [a.replace('$CYCLE', cycles[0]) if '$CYCLE' in a else a for a in args]
        if isinstance(step, dict):
            code, asked, _ = run_pty(argv + fill(step['pty']), env, step['answer'])
            out.append((code, f'asked: {asked}', ''))
        else:
            try:
                p = subprocess.run(argv + fill(step), env=env, capture_output=True, text=True, timeout=45, stdin=subprocess.DEVNULL)
                out.append((p.returncode, p.stdout, p.stderr))
            except subprocess.TimeoutExpired as e: out.append(('timeout', (e.stdout or b'').decode(), (e.stderr or b'').decode()))
        out.append(('files', state.read_text() if state.exists() else '', '\n'.join(sorted(str(f.relative_to(home)) for f in Path(home).rglob('*.lock')))))
    journals = [json.loads(f.read_text()) for f in (wallet / 'executions').glob('*.json')]
    telegram = Path(home) / 'telegram'
    result = {'out': out, 'journals': journals, 'sent': json.loads(post(port, '/sent')), 'telegram': telegram.read_text() if telegram.exists() else '', 'home': home}
    shutil.rmtree(home, ignore_errors=True)
    return result

def tidy(result, port, loose):
    """Numbers random ids, drops milliseconds and sorts what has no fixed order."""
    ids = {}
    def clean(text):
        text = text.replace(result['home'], '<home>').replace(f':{port}/', ':<port>/')
        text = re.sub(r'\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b', lambda m: ids.setdefault(m[0], f'<id{len(ids)}>'), text)
        text = re.sub(r'(\d\d:\d\d:\d\d)\.\d{3}Z', r'\1Z', text)
        if loose: text = '\n'.join(re.sub(r'(?<=: ).*', '...', l) if loose in l else l for l in text.split('\n'))
        return text
    def time_free(x):
        if isinstance(x, dict): return {k: ('<ms>' if k in ('startedAt', 'lastRebalanceAt', 'lastCompoundAt', 'createdAt', 'expiresAt') else ['<ms>'] * len(v) if k == 'rebalances' else time_free(v)) for k, v in x.items()}
        return [time_free(v) for v in x] if isinstance(x, list) else x
    out = []
    for code, a, b in result['out']:
        a, b = clean(a), clean(b)
        if code == 'timeout': b += 'timed out'
        if code == 'files' and a: a = time_free(json.loads(a))
        elif a.startswith(('{', '[')):
            a = re.sub(r'("(?:startedAt)": )\d+', r'\1<ms>', a)
        out.append((code, a, b))
    order = {v: k for k, v in ids.items()}
    journals = sorted((time_free(json.loads(clean(json.dumps(j)))) for j in result['journals']), key=lambda j: j['plan']['id'])
    return {'out': out, 'journals': journals, 'sent': result['sent'], 'telegram': clean(result['telegram'])}

def differences(a, b, path=''):
    if type(a) is not type(b): return [f'{path}: ts {a!r:.200} blood {b!r:.200}']
    if isinstance(a, dict): return [d for k in {**a, **b} for d in (differences(a[k], b[k], f'{path}.{k}') if k in a and k in b else [f'{path}.{k}: only in {"ts" if k in a else "blood"}'])]
    if isinstance(a, (list, tuple)):
        found = [] if len(a) == len(b) else [f'{path}: {len(a)} items in ts, {len(b)} in blood']
        return found + [d for i, (x, y) in enumerate(zip(a, b)) for d in differences(x, y, f'{path}[{i}]')]
    if a == b: return []
    if isinstance(a, str) and '\n' in a + b:
        la, lb = a.split('\n'), b.split('\n')
        return [f'{path} line {i + 1}:\n      ts    {x[:300]}\n      blood {y[:300]}' for i, (x, y) in enumerate(zip(la + [''] * len(lb), lb + [''] * len(la))) if x != y][:6]
    return [f'{path}:\n      ts    {a!s:.300}\n      blood {b!s:.300}']

def report(case, ts, blood, clis, verbose):
    """Prints how one scenario compared. Returns whether anything differed."""
    a, b = (tidy(r, port, case.get('loose')) for r, (_, port) in zip((ts, blood), clis))
    found = differences(a, b)
    leaked = [n for n, r in (('ts', ts), ('blood', blood)) if 'secret-key' in json.dumps(r)]
    if leaked: found.append(f'the RPC address leaked in {leaked}')
    count = len(blood['sent']['sent'])
    if bool(case.get('sent')) != bool(count): found.append(f'{count} transactions sent')
    if any(entry[0] == 'timeout' for entry in a['out'] + b['out']): found.append('a command timed out')
    if any(entry[2] for entry in b['out'] if entry[0] == 'files'): found.append('a lock was left behind')
    print(f'{"DIFF" if found else "same"}  {case["name"]} ({count} transactions)', flush=True)
    for d in found[:12]: print('   ', d)
    if verbose:
        for code, x, y in b['out']:
            if code != 'files': print('    |', code, '\n    | '.join((x + y).split('\n')))
        if b['telegram']: print('    | telegram:', b['telegram'])
    return bool(found)

def main():
    args = sys.argv[1:]
    if '--sign' not in args: sys.exit('This signs Base transactions with a public test phrase, for a local stub. Pass --sign to allow it.')
    only = args[args.index('--only') + 1] if '--only' in args else ''
    shard, shards = map(int, (args[args.index('--shard') + 1] if '--shard' in args else '0/1').split('/'))
    cases = [c for c in CASES if only in c['name']][shard::shards]
    clis = [(['bun', str(PACKAGE / 'src/cli.ts')], 8611 + 2 * shard), ([str(BLOOD)], 8612 + 2 * shard)]
    stubs = [subprocess.Popen(['bun', str(ROOT / 'tools/alm_stub.ts'), str(port)], stdout=subprocess.PIPE, env={**os.environ, 'TS_PACKAGE': str(PACKAGE)}) for _, port in clis]
    failed = 0
    try:
        for s in stubs: s.stdout.readline()
        with ThreadPoolExecutor(2) as pool:
            for case in cases:
                ts, blood = pool.map(lambda c: play(c[0], c[1], case), clis)
                failed += report(case, ts, blood, clis, '--verbose' in args)
    finally:
        for s in stubs: s.kill()
    print(f'{len(cases) - failed} of {len(cases)} scenarios match')
    sys.exit(1 if failed else 0)

main()
