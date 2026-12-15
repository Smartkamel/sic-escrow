// MIT License - Offline unit tests + live Base mainnet SICEscrow check (Node 22+)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Abi = require('./abi.js');

// 1. Offline ABI encoding / decoding tests
{
  assert.equal(Abi.encodeGetTask(4), '0x1d65e77e' + '4'.padStart(64, '0'));
  assert.equal(Abi.formatUsdc(15_000_000n), '15.00');
  assert.equal(Abi.formatUsdc(14_925_000n), '14.925');
  assert.equal(Abi.formatUsdc(5_000n), '0.005');
  assert.equal(Abi.formatUsdc(0n), '0.00');
  assert.equal(Abi.formatRelative(1000, 940), 'in 1m');
  assert.equal(Abi.formatRelative(900, 1000), '1m ago');
  assert.equal(Abi.formatUtc(1796374112), '2026-12-04 08:48:32 UTC');
  assert.equal(Abi.validateRpcUrl('https://mainnet.base.org'), 'https://mainnet.base.org/');
  assert.equal(Abi.validateRpcUrl('javascript:alert(1)'), null);
  assert.equal(Abi.validateRpcUrl('http://evil.example.com'), null);

  // Decode synthetic ABI string "SICEscrow-0.3.0"
  const strHex =
    '0x' +
    Abi.encodeUint256(32) +
    Abi.encodeUint256(15) +
    Buffer.from('SICEscrow-0.3.0', 'utf8').toString('hex').padEnd(64, '0');
  assert.equal(Abi.decodeString(strHex), 'SICEscrow-0.3.0');

  // Decode synthetic 11-word Task struct
  const fakeTaskHex =
    '0x' +
    Abi.encodeAddress('0xBFCa846b085C94C490488d036735ce903da2FaAa') +
    Abi.encodeAddress('0x0000000000000000000000000000000000000000') +
    Abi.encodeUint256(15_000_000n) +
    Abi.encodeUint256(1797694408) +
    Abi.encodeUint256(1796484849) +
    Abi.encodeUint256(0) +
    Abi.encodeUint256(50) +
    Abi.encodeUint256(1) + // Status.Open
    'a'.repeat(64) +
    '0'.repeat(64) +
    '0'.repeat(64);
  const decoded = Abi.decodeTask(9, fakeTaskHex);
  assert.equal(decoded.id, 9);
  assert.equal(decoded.status, 'Open');
  assert.equal(decoded.amount, 15_000_000n);
  assert.equal(decoded.feeBpsSnapshot, 50);

  // Encode & decode synthetic aggregate3 payload
  const encodedAgg = Abi.encodeAggregate3([
    { target: Abi.DEFAULT_CONTRACT, allowFailure: false, callData: Abi.SEL.VERSION },
    { target: Abi.DEFAULT_CONTRACT, allowFailure: true, callData: Abi.encodeGetTask(1) },
  ]);
  assert.ok(encodedAgg.startsWith('0x82ad56cb'));
  console.log('[UNIT] PASS offline ABI encoder/decoder & formatters');
}

// 2. Live Base mainnet contract verification (Tasks 1..4)
{
  const board = await Abi.fetchBoard(Abi.DEFAULT_RPCS, Abi.DEFAULT_CONTRACT);
  assert.equal(board.meta.version, 'SICEscrow-0.3.0');
  assert.ok(board.meta.nextTaskId >= 5, `Expected nextTaskId >= 5, got ${board.meta.nextTaskId}`);
  assert.ok(board.tasks.length >= 4, `Expected >= 4 tasks, got ${board.tasks.length}`);

  for (let id = 1; id <= 4; id++) {
    const t = board.tasks.find((x) => x.id === id);
    assert.ok(t, `Missing live Task #${id}`);
    assert.notEqual(t.poster, Abi.ZERO_ADDR);
    assert.notEqual(t.specHash, Abi.ZERO_HASH);
    assert.ok(t.deadline > 1_700_000_000);
  }
  console.log(
    `[LIVE] PASS rpc=${board.rpcUrl} transport=${board.transport} latency=${board.latencyMs}ms version=${board.meta.version} tasks=${board.tasks.length}`
  );

  // Also explicitly verify JSON-RPC Batch fallback path returns identical task count
  const batchRes = await Abi.ethBatchCalls(
    board.rpcUrl,
    [1, 2, 3, 4].map((id) => ({ target: Abi.DEFAULT_CONTRACT, callData: Abi.encodeGetTask(id) }))
  );
  assert.equal(batchRes.length, 4);
  assert.ok(batchRes.every((r) => r.success && r.returnData.length > 10));
  console.log('[BATCH_FALLBACK] PASS JSON-RPC batch returned Tasks 1..4');
}
