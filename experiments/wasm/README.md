# The SDK as WebAssembly

A working prototype for hosts such as Cloudflare Workers. `worker.blood` exports `aero_run`, which takes an action as JSON and returns its result. The host answers chain requests through two imported functions: when an answer is missing, it fetches it and calls again. `host.mjs` does that in Node.

To build it, copy `worker.blood` into `src/`, add the manifest lines in `package.diff`, and run:

    blood build aero --emit cdylib --target wasm32-unknown-unknown -o aero.wasm
    node host.mjs

On 23 December 2026 the module was 1 MB (376 KB compressed) and returned the same quote as the native binary, and an unsigned swap plan. Still to do before anyone uses it: a quote sends 694 requests, because a group of routes that waits for its answer is split into single quotes, and it was run in Node, not in a Worker.
