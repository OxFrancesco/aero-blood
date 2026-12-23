#!/usr/bin/env python3
"""Compares the Blood CLI with Velodrome's official Python SDK on the same recorded chain answers.

usage: <venv with sugar-sdk installed>/bin/python official.py [quotes] [positions] [epochs] [pools]
Environment: AERO, PROXY (tools/proxy.ts). Reads only.
"""
import json, os, subprocess, sys, tempfile, time
from sugar.chains import BaseChain
from web3 import Web3
RPC, AERO = os.environ.get('PROXY', 'http://127.0.0.1:8598') + '/8453', os.environ['AERO']
ENV = {'PATH': os.environ['PATH'], 'HOME': tempfile.mkdtemp(), 'SUGAR_RPC_URI_8453': RPC}
def aero(*a):
    p = subprocess.run([AERO, *a], env=ENV, capture_output=True, text=True)
    if p.returncode: raise RuntimeError(p.stderr.strip()[:200])
    return json.loads(p.stdout)
# By address, so both sides mean the same contracts whatever is listed that day.
IDS = {'ETH': 'ETH', 'USDC': '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', 'AERO': '0x940181a94A35A4569E4529A3CDfB74e38FD98631', 'cbBTC': '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', 'DAI': '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', 'USDbC': '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA'}
PAIRS = [('ETH', 'USDC', 0.5), ('USDC', 'AERO', 1000), ('AERO', 'ETH', 250), ('cbBTC', 'ETH', 0.05), ('USDC', 'ETH', 25000), ('DAI', 'AERO', 40)]
OWNERS = ['0xb093da272a66d47b7445ca389cebdc6d3ac7753d', '0x4a4c71fd1cfa1971bbbed65bc0d699043fa474e4']
want = sys.argv[1:] or ['quotes', 'positions', 'epochs', 'pools']
report = {}
with BaseChain(rpc_uri=RPC) as c:
    if 'quotes' in want:
        tokens = {}
        every = c.get_all_tokens()
        report['tokens'] = {'all': len(every), 'listed': sum(t.listed for t in every)}; print(report['tokens'], flush=True)
        for name, i in IDS.items():
            for t in every:
                if t.token_address.lower() == i.lower(): tokens.setdefault(name, t)
        # On this many pools the official SDK looks for minutes just to list its paths. Both sides get the
        # pools between connector tokens and the pair, which is the rule the Blood and TypeScript SDKs use.
        everything, connectors = c.get_pools_for_swaps(), {x.lower() for x in c.settings.connector_tokens_addrs}
        rows = []
        for f, t, n in PAIRS:
            a, b = tokens.get(f), tokens.get(t)
            if not a or not b: rows.append((f, t, n, 'no such token')); print(rows[-1], flush=True); continue
            ends = {(x.wrapped_token_address or x.token_address).lower() for x in (a, b)}
            near = [p for p in everything if p.token0_address.lower() in connectors | ends and p.token1_address.lower() in connectors | ends]
            c.get_pools_for_swaps = lambda near=near: near
            print(f, t, len(near), 'pools', len(c.get_paths_for_quote(a, b, near, c.settings.excluded_tokens_addrs)), 'paths', flush=True)
            s = time.time(); q = c.get_quote(a, b, int(n * 10 ** a.decimals)); s = time.time() - s
            try: mine = int(aero('quote', '--from-token', IDS[f], '--to-token', IDS[t], '--amount', str(n), '--use-decimals')['amount_out'])
            except RuntimeError as e: mine = str(e)
            theirs = q.amount_out if q else None
            row = (f, t, n, theirs, mine, round((mine / theirs - 1) * 100, 4) if theirs and isinstance(mine, int) else None, [p.symbol if hasattr(p, 'symbol') else p.type for p, _ in q.path] if q else None)
            rows.append(row); print(row, f'{s:.1f}s', flush=True)
        report['quotes'] = rows
    if 'positions' in want:
        fields = ['liquidity', 'staked', 'amount_token0', 'amount_token1', 'staked_token0', 'staked_token1', 'unstaked_earned0', 'unstaked_earned1', 'emissions_earned']
        for o in OWNERS:
            theirs = {(p.pool.lp.lower(), str(p.id)): {**{f: str(getattr(p, f)) for f in fields}, 'tick_lower': p.tick_lower, 'tick_upper': p.tick_upper} for p in c.get_positions(Web3.to_checksum_address(o))}
            mine = {(p['pool']['lp'].lower(), p['id']): {**{f: p[f] for f in fields}, 'tick_lower': p['tick_lower'], 'tick_upper': p['tick_upper']} for p in aero('positions', '--owner', o)}
            report[f'positions {o[:8]}'] = {'official': len(theirs), 'blood': len(mine), 'equal': theirs == mine, 'differences': [(k[1], theirs.get(k), mine.get(k)) for k in {*theirs, *mine} if theirs.get(k) != mine.get(k)][:4]}
            print(report[f'positions {o[:8]}'], flush=True)
    if 'epochs' in want:
        for lp in ('0xb2cc224c1c9feE385f8ad6a55b4d94E92359DC59', '0x6cDcb1C4A4D1C3C6d054b27AC5B77e89eAFb971d'):
            theirs = [(e.ts, e.votes, e.emissions, e.total_fees, e.total_incentives) for e in c.get_pool_epochs(lp, 0, 5)]
            mine = [(e['ts'], int(e['votes']), int(e['emissions']), e['total_fees'], e['total_incentives']) for e in aero('epochs', '--lp', lp, '--limit', '5')]
            close = lambda a, b: abs(a - b) <= 1e-9 * max(abs(a), abs(b), 1)
            ok = len(theirs) == len(mine) and all(a[:3] == b[:3] and close(a[3], b[3]) and close(a[4], b[4]) for a, b in zip(theirs, mine))
            report[f'epochs {lp[:8]}'] = {'equal': ok, 'first': [str(x) for x in (theirs[:1] + mine[:1])]}
            print(report[f'epochs {lp[:8]}'], flush=True)
    if 'pools' in want:
        theirs = {p.lp.lower(): p for p in c.get_pools()}
        mine = aero('pools', '--full', '--limit', '100')
        missing = [p['symbol'] for p in mine if p['lp'].lower() not in theirs]
        off = [(p['symbol'], theirs[p['lp'].lower()].tvl, p['tvl']) for p in mine if p['lp'].lower() in theirs and abs(theirs[p['lp'].lower()].tvl - p['tvl']) > 1e-9 * max(p['tvl'], 1)]
        report['pools'] = {'official': len(theirs), 'compared': len(mine), 'missing there': missing[:5], 'different TVL': len(off), 'examples': off[:5]}
        print(report['pools'], flush=True)
json.dump(report, open(os.environ.get('OUT', '/tmp/official.json'), 'w'), indent=1, default=str)
