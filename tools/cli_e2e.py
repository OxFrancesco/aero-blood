#!/usr/bin/env python3
"""Runs a built `aero` in a real terminal whose stdout is piped, as in `aero swap ... | jq`.

usage: PROXY=http://127.0.0.1:8597 cli_e2e.py <aero>      (tools/proxy.ts replaying Base answers)

Every question is answered with no, and the wallet is made for the run. Nothing is signed or sent.
"""
import json, os, pty, select, subprocess, sys, tempfile, time
aero, proxy = os.path.abspath(sys.argv[1]), os.environ.get('PROXY', 'http://127.0.0.1:8597')
home = tempfile.mkdtemp(prefix='aero-cli-')
env = {'PATH': os.environ['PATH'], 'HOME': home, 'TERM': 'xterm', 'SUGAR_WALLET_DIR': f'{home}/w', 'SUGAR_WALLET_PASSPHRASE': 'only for this test',
       'SUGAR_RPC_URI_8453': f'{proxy}/8453', 'SUGAR_QUOTE_CALL_BYTES': '1024', 'AERO_CACHE_DIR': f'{home}/cache'}

def run(args, answers=(), piped=True, more={}):
    """Gives the program a terminal for stdin and stderr. Returns exit code, stdout and the terminal's text."""
    main, side = pty.openpty()
    child = subprocess.Popen([aero, *args], stdin=side, stderr=side, stdout=subprocess.PIPE if piped else side, env={**env, **more}, start_new_session=True)
    os.close(side)
    out, seen, left, asked = b'', b'', list(answers), 0
    fds = [main] + ([child.stdout.fileno()] if piped else [])
    end = time.time() + 60
    while fds and time.time() < end:
        for fd in select.select(fds, [], [], 0.2)[0]:
            try: data = os.read(fd, 65536)
            except OSError: data = b''
            if not data: fds.remove(fd); continue
            if fd == main: seen += data
            else: out += data
        while left and seen.count(b'[y/N] ') > asked: asked += 1; os.write(main, left.pop(0).encode() + b'\r')
        if child.poll() is not None and not select.select(fds, [], [], 0.1)[0]: break
    return child.wait(5), out.decode(), seen.decode(errors='replace')

checks = 0
def check(name, ok, *detail):
    global checks
    if not ok: sys.exit(f'FAILED {name}: {detail}')
    checks += 1

code, _, seen = run(['wallet', 'create'], ['y'], piped=False)
check('a wallet is made for the run', code == 0 and 'Wallet created' in seen, code)
swap = ['swap', '--from-token', 'ETH', '--to-token', 'USDC', '--amount', '0.1', '--use-decimals']

code, out, seen = run(swap, ['n'])
check('the plan and the question are on the terminal', 'Swap on Base' in seen and 'Sign and send? [y/N]' in seen, seen)
check('no is final, and the pipe stays empty', out == '' and 'Cancelled. Nothing was sent.' in seen, out, seen)

code, out, seen = run([*swap, '--dry-run'])
check('a piped preview is JSON and nothing else', code == 0 and json.loads(out)['transactions'] and '[y/N]' not in seen, out[:80], seen)

code, out, seen = run(['quote', '0.1', 'ETH', 'USDC'])
check('a piped quote is JSON', code == 0 and json.loads(out)['amount_out_decimal'] > 0, out[:80])
check('the spinner leaves a clean line', '\x1b[K' in seen.rsplit('Finding the best price', 1)[-1] if 'Finding the best price' in seen else True, seen[-80:])

for args in (['quote', '--json'], ['quote', '0.1', 'ETH', '--json'], ['stocks', 'buy', '--json'], ['lock', '--json'], ['stake', '--json']):
    code, out, seen = run(args, piped=False)
    check(f'{args} asks nothing', code == 1 and '[y/N]' not in seen and '❯' not in seen and '?' not in seen, seen)

code, out, seen = run(['stake', '--dry-run', '0', '--pool', '0xb2cc224c1c9feE385f8ad6a55b4d94E92359DC59', '--yes'])
check('a number after --dry-run never turns it off', code == 1 and out == '', out, seen)

code, out, seen = run(['quote', '0.1', 'ETH', 'USDC'], more={'NO_COLOR': '1', 'SUGAR_NO_CACHE': '1'})
check('NO_COLOR has no colours', '\x1b[36m' not in seen, seen[:80])
code, out, seen = run(['quote', '0.1', 'ETH', 'USDC'], more={'TERM': 'dumb', 'SUGAR_NO_CACHE': '1'})
check('a dumb terminal gets no spinner', '\r' not in seen.replace('\r\n', ''), seen[:80])
subprocess.run(['rm', '-rf', home])
print(f'{checks} checks passed')
