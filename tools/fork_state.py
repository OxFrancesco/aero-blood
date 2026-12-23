#!/usr/bin/env python3
"""Serves the state of Base at one block to anvil, from a file on disk.

anvil asks for storage one slot at a time, which takes minutes for a list of pools. This asks the
node which slots a call reads, fetches them a hundred at a time and answers anvil from memory.
Start it, send the calls you will make to it, then POST /fill once. POST /want takes a list of
[address, slot] to fetch as well.

    python3 tools/fork_state.py <port> <block> <cache file>
"""
import json, os, sys, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PORT, BLOCK, FILE = int(sys.argv[1]), hex(int(sys.argv[2])), sys.argv[3]
TRACER, STATE = 'https://mainnet.base.org', 'https://base-mainnet.public.blastapi.io'
KEPT = {'eth_getStorageAt', 'eth_getCode', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getBlockByNumber', 'eth_getBlockByHash'}
kept = json.load(open(FILE)) if os.path.exists(FILE) else {}
whole = set()
wanted, lock, turn, last = set(), threading.Lock(), threading.Lock(), [0.0]
misses, missed, refused, tracing = [0], [], {}, [True]


def post(url, body, tries=8):
    for i in range(tries):
        if url == TRACER:
            with turn: time.sleep(max(0, last[0] + 0.06 - time.time())); last[0] = time.time()
        try:
            r = urllib.request.Request(url, json.dumps(body).encode(), {'content-type': 'application/json', 'user-agent': 'curl/8'})
            a = json.load(urllib.request.urlopen(r, timeout=40))
            limited = isinstance(a, dict) and 'error' in a and ('limit' in str(a['error']).lower() or 'too many' in str(a['error']).lower())
            if not limited: return a
        except (OSError, ValueError): pass
        time.sleep(0.4 * (i + 1))
    raise RuntimeError(f'{url} kept refusing')


def key(method, params): return method + ' ' + json.dumps(params).lower()


def pinned(params):
    # anvil names the block by its hash. There is only one block here.
    return [BLOCK if p in ('latest', 'pending') or isinstance(p, dict) and 'blockHash' in p else p for p in params]


def answer(call):
    method, params = call['method'], pinned(call.get('params', []))
    if method == 'eth_chainId': return {'result': '0x2105'}
    if method == 'eth_blockNumber': return {'result': BLOCK}
    if method == 'net_version': return {'result': '8453'}
    k = key(method, params)
    if k in kept: return {'result': kept[k]}
    if method == 'eth_call' and tracing[0]:
        # Which slots the call reads, so a fork that repeats it finds them here.
        traced = post(TRACER, {'jsonrpc': '2.0', 'id': 1, 'method': 'eth_createAccessList', 'params': [{'from': '0x' + '11' * 20, **params[0]}, params[1]]})
        if 'error' in traced: refused['trace: ' + str(traced['error'])[:120]] = refused.get('trace: ' + str(traced['error'])[:120], 0) + 1
        else: whole.add(k)
        with lock:
            for a in traced.get('result', {}).get('accessList', []):
                wanted.add((a['address'].lower(), None)); wanted.update((a['address'].lower(), s) for s in a['storageKeys'])
            wanted.add((params[0]['to'].lower(), None))
    elif method != 'eth_call': misses[0] += 1; missed.append(k[:150])
    a = post(STATE if method != 'eth_call' or len(params) < 3 else TRACER, {'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params})
    # A call is kept once its slots are known, so the next run needs neither.
    if 'result' in a and (method in KEPT or k in whole) and a['result'] is not None:
        with lock: kept[k] = a['result']
    return {x: a[x] for x in ('result', 'error') if x in a}


def fill():
    asks = []
    for address, slot in sorted(wanted, key=str):
        if slot is None: asks += [(m, [address, BLOCK]) for m in ('eth_getCode', 'eth_getBalance', 'eth_getTransactionCount')]
        else: asks.append(('eth_getStorageAt', [address, slot, BLOCK])); 
    asks = [a for a in asks if key(*a) not in kept]
    def part(chunk):
        # A batch can fail in part when the endpoint is busy.
        for i in range(10):
            got = post(STATE, [{'jsonrpc': '2.0', 'id': i, 'method': m, 'params': p} for i, (m, p) in enumerate(chunk)])
            with lock:
                for r in got if isinstance(got, list) else []:
                    if 'result' in r: kept[key(*chunk[r['id']])] = r['result']
                    else: refused[str(r.get('error'))[:90]] = refused.get(str(r.get('error'))[:90], 0) + 1
            chunk = [c for c in chunk if key(*c) not in kept]
            if not chunk: return
            time.sleep(0.5 * (i + 1))
    with ThreadPoolExecutor(4) as pool: list(pool.map(part, [asks[i:i + 100] for i in range(0, len(asks), 100)]))
    save()
    return {'asked': len(asks), 'missing': sum(key(*a) not in kept for a in asks), 'refused': refused}


def save():
    with lock: text = json.dumps(kept)
    with open(FILE + '.new', 'w') as f: f.write(text)
    os.replace(FILE + '.new', FILE)


def slot_key(params):
    # anvil writes slots without leading zeros, access lists write all 64 digits.
    return [params[0], '0x' + params[1][2:].rjust(64, '0'), *params[2:]]


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    # Headers and body leave together. Two small writes would cost 40 ms on every request.
    disable_nagle_algorithm, wbufsize = True, -1
    def log_message(self, *_): pass
    def do_POST(self):
        body = self.rfile.read(int(self.headers['content-length'] or 0))
        try:
            if self.path == '/fill': out = fill()
            elif self.path == '/want': wanted.update(map(tuple, json.loads(body))); out = {'wanted': len(wanted)}
            elif self.path == '/quiet': tracing[0] = False; out = {}
            elif self.path == '/save': save(); out = {'misses': misses[0], 'kept': len(kept), 'last': missed[-3:]}
            else:
                calls = json.loads(body); many = isinstance(calls, list); done = []
                for c in calls if many else [calls]:
                    if c['method'] == 'eth_getStorageAt': c['params'] = slot_key(c['params'])
                    done.append({'jsonrpc': '2.0', 'id': c['id'], **answer(c)})
                out = done if many else done[0]
        except Exception as e: out = {'jsonrpc': '2.0', 'id': None, 'error': {'code': -32000, 'message': f'{type(e).__name__}: {e}'}}
        data = json.dumps(out).encode()
        self.send_response(200); self.send_header('content-type', 'application/json'); self.send_header('content-length', str(len(data))); self.end_headers()
        try: self.wfile.write(data); self.wfile.flush()
        except OSError: pass


ThreadingHTTPServer(('127.0.0.1', PORT), Handler).serve_forever()
