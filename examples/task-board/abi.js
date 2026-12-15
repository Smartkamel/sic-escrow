// MIT License - Zero-dependency ABI & RPC helper for SICEscrow v0.3.0 (Base mainnet)
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  root.SicAbi = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_CONTRACT = '0x6a156bb17046cb941b79ac7691b242163f98a472';
  const MULTICALL3_ADDRESS = '0xcA11bde05977b3631167028862bE2a173976CA11';
  const BASESCAN_BASE = 'https://basescan.org';

  const DEFAULT_RPCS = [
    'https://mainnet.base.org',
    'https://base-rpc.publicnode.com',
    'https://base.llamarpc.com',
  ];

  // Exact 4-byte selectors verified against src/SICEscrow.sol
  const SEL = {
    VERSION: '0xffa1ad74',
    nextTaskId: '0xfdc3d8d7',
    getTask: '0x1d65e77e',
    totalEscrowed: '0xf9168231',
    feeBps: '0x24a9d853',
    maxTaskAmount: '0xb77a9548',
    maxTotalEscrowed: '0xc0456d65',
    newTasksPaused: '0xb9ab1187',
    reviewWindow: '0x9ca4218f',
    aggregate3: '0x82ad56cb',
  };

  const STATUS_NAMES = [
    'None',
    'Open',
    'Assigned',
    'Submitted',
    'Disputed',
    'Accepted',
    'Refunded',
    'Resolved',
    'Cancelled',
  ];

  const ZERO_HASH = '0x' + '0'.repeat(64);
  const ZERO_ADDR = '0x' + '0'.repeat(40);

  function strip0x(hex) {
    if (typeof hex !== 'string') throw new Error('Expected hex string');
    return hex.startsWith('0x') || hex.startsWith('0X') ? hex.slice(2) : hex;
  }

  function pad32(hexNoPrefix) {
    if (hexNoPrefix.length > 64) throw new Error('Value exceeds 32 bytes');
    return hexNoPrefix.padStart(64, '0');
  }

  function encodeUint256(val) {
    const n = BigInt(val);
    if (n < 0n) throw new Error('Negative uint256');
    return pad32(n.toString(16));
  }

  function encodeAddress(addr) {
    const clean = strip0x(addr).toLowerCase();
    if (!/^[0-9a-f]{40}$/.test(clean)) throw new Error('Invalid address: ' + addr);
    return pad32(clean);
  }

  function encodeGetTask(taskId) {
    return SEL.getTask + encodeUint256(taskId);
  }

  function wordAt(cleanHex, wordIndex) {
    const start = wordIndex * 64;
    if (start + 64 > cleanHex.length) {
      throw new Error('Unexpected end of ABI data at word ' + wordIndex);
    }
    return cleanHex.slice(start, start + 64);
  }

  function decodeUint256(hex, wordIndex = 0) {
    const clean = strip0x(hex);
    return BigInt('0x' + wordAt(clean, wordIndex));
  }

  function decodeBool(hex, wordIndex = 0) {
    return decodeUint256(hex, wordIndex) !== 0n;
  }

  function decodeAddress(hex, wordIndex = 0) {
    const w = wordAt(strip0x(hex), wordIndex);
    return '0x' + w.slice(24).toLowerCase();
  }

  function decodeBytes32(hex, wordIndex = 0) {
    return '0x' + wordAt(strip0x(hex), wordIndex).toLowerCase();
  }

  function hexToBytes(cleanHex) {
    const len = cleanHex.length / 2;
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = parseInt(cleanHex.slice(i * 2, i * 2 + 2), 16);
    }
    return out;
  }

  function decodeString(hex) {
    const clean = strip0x(hex);
    if (clean.length < 128) return '';
    const offsetBytes = Number(BigInt('0x' + wordAt(clean, 0)));
    const lenWordIndex = offsetBytes / 32;
    const byteLen = Number(BigInt('0x' + wordAt(clean, lenWordIndex)));
    const dataStart = (lenWordIndex + 1) * 64;
    const slice = clean.slice(dataStart, dataStart + byteLen * 2);
    const bytes = hexToBytes(slice);
    return new TextDecoder().decode(bytes);
  }

  function decodeTask(taskId, hex) {
    const clean = strip0x(hex);
    if (clean.length < 11 * 64) {
      throw new Error('Invalid Task ABI payload length: ' + clean.length);
    }
    const statusIdx = Number(decodeUint256(clean, 7));
    return {
      id: Number(taskId),
      poster: decodeAddress(clean, 0),
      worker: decodeAddress(clean, 1),
      amount: decodeUint256(clean, 2),
      deadline: Number(decodeUint256(clean, 3)),
      postedAt: Number(decodeUint256(clean, 4)),
      submittedAt: Number(decodeUint256(clean, 5)),
      feeBpsSnapshot: Number(decodeUint256(clean, 6)),
      statusCode: statusIdx,
      status: STATUS_NAMES[statusIdx] || 'Unknown',
      specHash: decodeBytes32(clean, 8),
      resultHash: decodeBytes32(clean, 9),
      disputeReasonHash: decodeBytes32(clean, 10),
    };
  }

  // Encode Multicall3.aggregate3((address target, bool allowFailure, bytes callData)[])
  function encodeAggregate3(calls) {
    const count = calls.length;
    const headSize = count * 32;
    const encodedTuples = [];
    let tailOffset = headSize;

    for (let i = 0; i < count; i++) {
      const c = calls[i];
      const dataHex = strip0x(c.callData);
      const byteLen = dataHex.length / 2;
      const paddedLen = Math.ceil(dataHex.length / 64) * 64;
      const paddedData = dataHex.padEnd(paddedLen, '0');
      const tupleHex =
        encodeAddress(c.target) +
        encodeUint256(c.allowFailure ? 1 : 0) +
        encodeUint256(96) + // 3 * 32 offset to callData bytes
        encodeUint256(byteLen) +
        paddedData;
      encodedTuples.push({ offset: tailOffset, tupleHex });
      tailOffset += tupleHex.length / 2;
    }

    let out = SEL.aggregate3 + encodeUint256(32) + encodeUint256(count);
    for (let i = 0; i < count; i++) out += encodeUint256(encodedTuples[i].offset);
    for (let i = 0; i < count; i++) out += encodedTuples[i].tupleHex;
    return out;
  }

  // Decode Multicall3.aggregate3 Result[] -> [{ success, returnData }]
  function decodeAggregate3(hex) {
    const clean = strip0x(hex);
    if (clean.length < 128) throw new Error('Empty Multicall3 result');
    const arrByteOffset = Number(decodeUint256(clean, 0));
    const arrStartHex = arrByteOffset * 2;
    const count = Number(BigInt('0x' + clean.slice(arrStartHex, arrStartHex + 64)));
    const elementsBase = arrStartHex + 64;
    const results = [];

    for (let i = 0; i < count; i++) {
      const relOffset = Number(BigInt('0x' + clean.slice(elementsBase + i * 64, elementsBase + (i + 1) * 64)));
      const tupleStart = elementsBase + relOffset * 2;
      const success = BigInt('0x' + clean.slice(tupleStart, tupleStart + 64)) !== 0n;
      const dataRelOffset = Number(BigInt('0x' + clean.slice(tupleStart + 64, tupleStart + 128)));
      const lenStart = tupleStart + dataRelOffset * 2;
      const byteLen = Number(BigInt('0x' + clean.slice(lenStart, lenStart + 64)));
      const dataHex = clean.slice(lenStart + 64, lenStart + 64 + byteLen * 2);
      results.push({ success, returnData: '0x' + dataHex });
    }
    return results;
  }

  function validateRpcUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return null;
    try {
      const parsed = new URL(url.trim());
      if (parsed.protocol === 'https:') return parsed.toString();
      if (
        parsed.protocol === 'http:' &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost')
      ) {
        return parsed.toString();
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  async function postJsonRpc(rpcUrl, payload, timeoutMs = 9000) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
      const res = await fetch(rpcUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller ? controller.signal : undefined,
      });
      if (res.status === 429) {
        const err = new Error('RPC rate limited (HTTP 429)');
        err.status = 429;
        throw err;
      }
      if (!res.ok) {
        const err = new Error('RPC HTTP ' + res.status);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function rpcCallWithRetry(rpcUrl, payload, maxAttempts = 2) {
    let lastErr;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await postJsonRpc(rpcUrl, payload);
      } catch (err) {
        lastErr = err;
        if (attempt + 1 < maxAttempts) {
          const delay = 250 * Math.pow(2, attempt);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }
    throw lastErr;
  }

  async function ethCall(rpcUrl, to, data) {
    const json = await rpcCallWithRetry(rpcUrl, {
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_call',
      params: [{ to, data }, 'latest'],
    });
    if (json.error) throw new Error(json.error.message || 'RPC eth_call error');
    return json.result;
  }

  async function ethBatchCalls(rpcUrl, calls) {
    if (calls.length === 0) return [];
    const reqs = calls.map((c, idx) => ({
      jsonrpc: '2.0',
      id: idx + 1,
      method: 'eth_call',
      params: [{ to: c.target, data: c.callData }, 'latest'],
    }));
    const json = await rpcCallWithRetry(rpcUrl, reqs);
    if (!Array.isArray(json)) throw new Error('Batch RPC did not return array');
    const byId = new Map();
    for (const item of json) byId.set(item.id, item);
    return calls.map((_, idx) => {
      const entry = byId.get(idx + 1);
      if (!entry || entry.error || !entry.result || entry.result === '0x') {
        return { success: false, returnData: '0x' };
      }
      return { success: true, returnData: entry.result };
    });
  }

  async function batchedCalls(rpcUrl, calls) {
    if (calls.length === 0) return { transport: 'none', results: [] };
    try {
      const calldata = encodeAggregate3(calls);
      const raw = await ethCall(rpcUrl, MULTICALL3_ADDRESS, calldata);
      if (raw && raw !== '0x') {
        return { transport: 'Multicall3', results: decodeAggregate3(raw) };
      }
    } catch (_) {
      // Fall through to JSON-RPC batch if Multicall3 is unavailable on custom endpoint
    }
    const results = await ethBatchCalls(rpcUrl, calls);
    return { transport: 'JSON-RPC Batch', results };
  }

  async function loadBoardFromRpc(rpcUrl, contractAddress) {
    const metaCalls = [
      { target: contractAddress, allowFailure: false, callData: SEL.VERSION },
      { target: contractAddress, allowFailure: false, callData: SEL.nextTaskId },
      { target: contractAddress, allowFailure: false, callData: SEL.totalEscrowed },
      { target: contractAddress, allowFailure: false, callData: SEL.feeBps },
      { target: contractAddress, allowFailure: false, callData: SEL.maxTaskAmount },
      { target: contractAddress, allowFailure: false, callData: SEL.maxTotalEscrowed },
      { target: contractAddress, allowFailure: false, callData: SEL.newTasksPaused },
      { target: contractAddress, allowFailure: false, callData: SEL.reviewWindow },
    ];

    const metaRes = await batchedCalls(rpcUrl, metaCalls);
    const r = metaRes.results;
    if (r.length < 8 || r.some((x) => !x.success)) {
      throw new Error('Contract metadata read failed');
    }

    const version = decodeString(r[0].returnData);
    const nextTaskId = Number(decodeUint256(r[1].returnData));
    const totalEscrowed = decodeUint256(r[2].returnData);
    const feeBps = Number(decodeUint256(r[3].returnData));
    const maxTaskAmount = decodeUint256(r[4].returnData);
    const maxTotalEscrowed = decodeUint256(r[5].returnData);
    const newTasksPaused = decodeBool(r[6].returnData);
    const reviewWindow = Number(decodeUint256(r[7].returnData));

    const tasks = [];
    let transport = metaRes.transport;

    if (nextTaskId > 1) {
      const taskCalls = [];
      const CHUNK = 40;
      for (let id = 1; id < nextTaskId; id++) {
        taskCalls.push({
          id,
          call: { target: contractAddress, allowFailure: true, callData: encodeGetTask(id) },
        });
      }
      for (let i = 0; i < taskCalls.length; i += CHUNK) {
        const slice = taskCalls.slice(i, i + CHUNK);
        const batch = await batchedCalls(
          rpcUrl,
          slice.map((s) => s.call)
        );
        transport = batch.transport;
        for (let j = 0; j < slice.length; j++) {
          const item = batch.results[j];
          if (item && item.success && item.returnData && item.returnData !== '0x') {
            tasks.push(decodeTask(slice[j].id, item.returnData));
          }
        }
      }
    }

    return {
      rpcUrl,
      transport,
      contractAddress,
      meta: {
        version,
        nextTaskId,
        totalEscrowed,
        feeBps,
        maxTaskAmount,
        maxTotalEscrowed,
        newTasksPaused,
        reviewWindow,
      },
      tasks,
    };
  }

  async function fetchBoard(rpcList, contractAddress = DEFAULT_CONTRACT) {
    const errors = [];
    for (const candidate of rpcList) {
      const valid = validateRpcUrl(candidate);
      if (!valid) {
        errors.push({ rpc: candidate, error: 'Invalid RPC URL (must be https:// or localhost)' });
        continue;
      }
      try {
        const t0 = Date.now();
        const board = await loadBoardFromRpc(valid, contractAddress);
        board.latencyMs = Date.now() - t0;
        board.fallbackErrors = errors;
        return board;
      } catch (err) {
        errors.push({ rpc: valid, error: err && err.message ? err.message : String(err) });
      }
    }
    const summary = errors.map((e) => `${e.rpc}: ${e.error}`).join(' | ');
    throw new Error('All Base RPC endpoints failed: ' + summary);
  }

  function formatUsdc(raw) {
    const val = typeof raw === 'bigint' ? raw : BigInt(raw || 0);
    const whole = val / 1_000_000n;
    const frac = (val % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
    const dec = frac.length < 2 ? frac.padEnd(2, '0') : frac;
    return `${whole.toLocaleString('en-US')}.${dec}`;
  }

  function formatUtc(unixSec) {
    if (!unixSec) return '—';
    const d = new Date(Number(unixSec) * 1000);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  }

  function formatRelative(unixSec, nowSec) {
    if (!unixSec) return '—';
    const now = typeof nowSec === 'number' ? nowSec : Math.floor(Date.now() / 1000);
    const diff = Number(unixSec) - now;
    const abs = Math.abs(diff);
    let unit, count;
    if (abs < 60) {
      unit = 's';
      count = abs;
    } else if (abs < 3600) {
      unit = 'm';
      count = Math.floor(abs / 60);
    } else if (abs < 86400) {
      unit = 'h';
      count = Math.floor(abs / 3600);
    } else {
      unit = 'd';
      count = Math.floor(abs / 86400);
    }
    return diff >= 0 ? `in ${count}${unit}` : `${count}${unit} ago`;
  }

  function shortHex(hex, left = 6, right = 4) {
    if (!hex) return '—';
    if (hex.length <= left + right + 3) return hex;
    return hex.slice(0, left + 2) + '...' + hex.slice(-right);
  }

  return {
    DEFAULT_CONTRACT,
    MULTICALL3_ADDRESS,
    BASESCAN_BASE,
    DEFAULT_RPCS,
    SEL,
    STATUS_NAMES,
    ZERO_HASH,
    ZERO_ADDR,
    encodeUint256,
    encodeAddress,
    encodeGetTask,
    encodeAggregate3,
    decodeUint256,
    decodeBool,
    decodeAddress,
    decodeBytes32,
    decodeString,
    decodeTask,
    decodeAggregate3,
    validateRpcUrl,
    ethCall,
    ethBatchCalls,
    batchedCalls,
    loadBoardFromRpc,
    fetchBoard,
    formatUsdc,
    formatUtc,
    formatRelative,
    shortHex,
  };
});
