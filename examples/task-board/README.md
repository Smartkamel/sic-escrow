# SIC Escrow Task Board (Read-Only)

Zero-dependency, read-only static web page that reads live tasks from `SICEscrow` (`0x6a156bb17046cb941b79ac7691b242163f98a472`) on **Base mainnet** — with no wallet connection, no private keys, no backend, and no external scripts.

## Features

- **Pure Static HTML/CSS/JS:** Runs directly on GitHub Pages or any static file server (`index.html`, `styles.css`, `abi.js`, `app.js`).
- **Batched RPC Reads:** Uses Base mainnet `Multicall3` (`0xcA11bde05977b3631167028862bE2a173976CA11`) to fetch contract metadata and tasks in batched `eth_call`s, with automatic fallback to standard JSON-RPC batching if a custom endpoint does not support Multicall3.
- **RPC Fallback & Retry:** Defaults to `https://mainnet.base.org` with automatic retry/backoff and fallback to `https://base-rpc.publicnode.com` and `https://base.llamarpc.com`. Users can supply a custom RPC URL via the UI or `?rpc=...`.
- **Clear Task Views & Filtering:** Shows task ID, status badge (with `Open` tasks visually highlighted), USDC amount (and worker net after `feeBpsSnapshot`), deadline in UTC + relative time, poster/worker BaseScan links + copy buttons, `specHash`, `resultHash`, and contract `VERSION` (`SICEscrow-0.3.0`).

## Run Locally

Serve `examples/task-board/` over any static server:

```bash
python3 -m http.server 8080 --directory examples/task-board
# open http://localhost:8080
```

## Run Automated Tests (Node 22+)

```bash
node examples/task-board/test.mjs
```

Verified against live Base mainnet `0x6a156bb17046cb941b79ac7691b242163f98a472` (`SICEscrow-0.3.0`), reading Tasks `#1` through `#4` via both `Multicall3` and `JSON-RPC Batch`.

## Deploy on GitHub Pages

1. Push `examples/task-board/` to your repository branch.
2. Under **Settings -> Pages**, choose **Deploy from a branch** (`/` root).
3. Open `https://<user>.github.io/<repo>/examples/task-board/`.

## License

MIT
