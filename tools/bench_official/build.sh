#!/bin/bash
# Builds the Blood driver in a workspace next to a copy of the package: build.sh <aero-blood> <folder>
set -e
W=$2; mkdir -p "$W"; rm -rf "$W/aero" "$W/bench"
git clone -q "$1" "$W/aero"; cp -r "$(dirname "$0")/blood" "$W/bench"
rm -f "$W/aero/package.lock"
# Blood takes `grants` only at the root of a workspace.
python3 -I - "$W" <<'P'
import re, sys
w = sys.argv[1]; p = f'{w}/aero/package.blood'; s = open(p).read()
g = re.search(r'\n    grants: \[.*?\n    \]', s, re.S)[0]
open(p, 'w').write(s.replace(g, ''))
open(f'{w}/workspace.blood', 'w').write('Workspace {\n    members: ["aero", "bench"]' + g + '\n}\n')
P
cd "$W"; blood pkg lock; blood build bench.main -o bench-blood
