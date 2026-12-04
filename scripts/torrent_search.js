#!/usr/bin/env node
'use strict';

// 磁力/种子搜索 + 秒级做种数探测。
// 搜索用 torrent-search-api；做种数来自 tracker announce，单条超时默认 3 秒。

const dgram = require('dgram');
const crypto = require('crypto');
const TorrentSearchApi = require('torrent-search-api');

// 最小 bencode 解码：只需要解析 tracker 返回的字典和整数
function bdecode(buf) {
  let pos = 0;
  function parse() {
    const ch = String.fromCharCode(buf[pos]);
    if (ch === 'i') {
      pos++;
      const end = buf.indexOf(0x65, pos);
      const n = Number(buf.toString('ascii', pos, end));
      pos = end + 1;
      return n;
    }
    if (ch === 'l') {
      pos++;
      const arr = [];
      while (buf[pos] !== 0x65) arr.push(parse());
      pos++;
      return arr;
    }
    if (ch === 'd') {
      pos++;
      const obj = {};
      while (buf[pos] !== 0x65) {
        const key = parse().toString('utf8');
        obj[key] = parse();
      }
      pos++;
      return obj;
    }
    const colon = buf.indexOf(0x3a, pos);
    const len = Number(buf.toString('ascii', pos, colon));
    const start = colon + 1;
    pos = start + len;
    return buf.subarray(start, pos);
  }
  return parse();
}

const DEFAULT_PROVIDERS = [
  '1337x', 'ThePirateBay', 'TorrentProject', 'KickassTorrents',
  'Limetorrents', 'Torrentz2', 'Torrent9', 'Eztv', 'Yts'
];

const PEER_ID = Buffer.from('-NL0100-' + crypto.randomBytes(6).toString('hex')).slice(0, 20);

function parseArgs(argv) {
  const args = { kw: '', limit: 20, providers: '', category: 'All', timeout: 3000, announce: true, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--kw') args.kw = argv[++i] || '';
    else if (a === '--limit') args.limit = parseInt(argv[++i], 10) || 20;
    else if (a === '--providers') args.providers = argv[++i] || '';
    else if (a === '--category') args.category = argv[++i] || 'All';
    else if (a === '--timeout') args.timeout = parseInt(argv[++i], 10) || 3000;
    else if (a === '--no-announce') args.announce = false;
    else if (a === '--json') args.json = true;
    else if (a === '-h' || a === '--help') args.help = true;
  }
  return args;
}

function log(msg) { process.stderr.write(msg + '\n'); }

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error((label || 'operation') + ' timeout')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function base32ToHex(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of s.toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v < 0) return null;
    bits += v.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex.slice(0, 40);
}

function parseMagnet(magnet) {
  let url;
  try { url = new URL(magnet); } catch (e) { return null; }
  let infohash = null;
  for (const xt of url.searchParams.getAll('xt')) {
    const m = /^urn:btih:([a-z0-9]+)$/i.exec(xt);
    if (!m) continue;
    const raw = m[1];
    if (raw.length === 40) infohash = raw.toLowerCase();
    else if (raw.length === 32) infohash = base32ToHex(raw);
    if (infohash) break;
  }
  if (!infohash) return null;
  const trackers = [...new Set(url.searchParams.getAll('tr').filter(Boolean))];
  return { infohash, trackers, dn: url.searchParams.get('dn') || '' };
}

function pctEncode(buf) {
  let out = '';
  for (const b of buf) out += '%' + b.toString(16).padStart(2, '0');
  return out;
}

async function httpAnnounce(tracker, infoHashBuf, timeoutMs) {
  const qs = [
    'info_hash=' + pctEncode(infoHashBuf),
    'peer_id=' + pctEncode(PEER_ID),
    'port=6881', 'uploaded=0', 'downloaded=0', 'left=0',
    'compact=1', 'event=started', 'numwant=0'
  ].join('&');
  const url = tracker + (tracker.includes('?') ? '&' : '?') + qs;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { 'User-Agent': 'netdisk-library/0.1' }
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const data = bdecode(buf);
  return {
    seeders: Number(data.complete) || 0,
    leechers: Number(data.incomplete) || 0
  };
}

function udpAnnounce(tracker, infoHashBuf, timeoutMs) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(tracker); } catch (e) { return reject(new Error('bad udp url')); }
    const port = Number(url.port) || 80;
    const socket = dgram.createSocket('udp4');
    const transactionId = crypto.randomBytes(4).readUInt32BE(0);
    let finished = false;

    const done = (err, result) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { socket.close(); } catch (e) { /* ignore */ }
      if (err) reject(err); else resolve(result);
    };
    const timer = setTimeout(() => done(new Error('udp timeout')), timeoutMs);

    socket.on('error', err => done(err));
    socket.on('message', msg => {
      try {
        if (msg.length < 8) return;
        const action = msg.readUInt32BE(0);
        const tid = msg.readUInt32BE(4);
        if (tid !== transactionId) return;
        if (action === 0) {
          if (msg.length < 16) return done(new Error('bad connect response'));
          const connectionId = msg.readBigUInt64BE(8);
          const req = Buffer.alloc(98);
          req.writeBigUInt64BE(connectionId, 0);
          req.writeUInt32BE(1, 8);
          req.writeUInt32BE(transactionId, 12);
          infoHashBuf.copy(req, 16);
          PEER_ID.copy(req, 36);
          req.writeBigUInt64BE(0n, 56);
          req.writeBigUInt64BE(0n, 64);
          req.writeBigUInt64BE(0n, 72);
          req.writeUInt32BE(2, 80);
          req.writeUInt32BE(0, 84);
          req.writeUInt32BE(crypto.randomBytes(4).readUInt32BE(0), 88);
          req.writeInt32BE(-1, 92);
          req.writeUInt16BE(6881, 96);
          socket.send(req, port, url.hostname);
        } else if (action === 1) {
          if (msg.length < 20) return done(new Error('bad announce response'));
          done(null, {
            seeders: msg.readUInt32BE(16),
            leechers: msg.readUInt32BE(12)
          });
        } else if (action === 3) {
          done(new Error('tracker error: ' + msg.toString('utf8', 8)));
        }
      } catch (e) {
        done(e);
      }
    });

    const connectReq = Buffer.alloc(16);
    connectReq.writeBigUInt64BE(0x41727101980n, 0);
    connectReq.writeUInt32BE(0, 8);
    connectReq.writeUInt32BE(transactionId, 12);
    try {
      socket.send(connectReq, port, url.hostname);
    } catch (e) {
      done(e);
    }
  });
}

function announceOne(tracker, infoHashBuf, timeoutMs) {
  if (/^udp:\/\//i.test(tracker)) return udpAnnounce(tracker, infoHashBuf, timeoutMs);
  if (/^https?:\/\//i.test(tracker)) return httpAnnounce(tracker, infoHashBuf, timeoutMs);
  return Promise.reject(new Error('unsupported tracker scheme'));
}

async function probeTrackers(trackers, infohashHex, timeoutMs) {
  const infoHashBuf = Buffer.from(infohashHex, 'hex');
  const list = trackers.slice(0, 10);
  const settled = await Promise.all(list.map(tracker =>
    withTimeout(announceOne(tracker, infoHashBuf, timeoutMs), timeoutMs + 500, 'announce')
      .then(r => ({ tracker, ok: true, seeders: r.seeders, leechers: r.leechers }))
      .catch(e => ({ tracker, ok: false, error: e.message }))
  ));
  const ok = settled.filter(r => r.ok);
  return {
    status: ok.length > 0 ? 'valid' : 'unknown',
    seeders: ok.length ? Math.max(...ok.map(r => r.seeders)) : null,
    leechers: ok.length ? Math.max(...ok.map(r => r.leechers)) : null,
    trackers: settled
  };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function searchProviders(kw, category, limit, providerNames, ms) {
  const all = TorrentSearchApi.getProviders().map(p => p.name);
  const wanted = providerNames.length ? providerNames : DEFAULT_PROVIDERS;
  const picked = all.filter(name => wanted.some(w => w.toLowerCase() === name.toLowerCase()));
  log('搜索站点: ' + picked.join(', '));

  const tasks = picked.map(name => {
    const provider = TorrentSearchApi.getProvider(name);
    if (!provider.isActive) provider.enableProvider();
    return withTimeout(provider.search(kw, category, limit), ms, name + ' search')
      .then(rows => (Array.isArray(rows) ? rows : []))
      .catch(e => { log('  ' + name + ' 失败: ' + e.message); return []; });
  });
  const results = (await Promise.all(tasks)).flat();
  log('站点返回 ' + results.length + ' 条');
  return results;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.kw) {
    console.error('用法: node torrent_search.js --kw "关键词" [--limit 20] [--providers a,b] [--category All] [--timeout 3000] [--no-announce] [--json]');
    process.exit(args.help ? 0 : 1);
  }
  const providerNames = args.providers ? args.providers.split(',').map(s => s.trim()).filter(Boolean) : [];
  const rows = await searchProviders(args.kw, args.category, args.limit, providerNames, 15000);

  // 取 magnet
  const enriched = await mapLimit(rows, 6, async row => {
    let magnet = row.magnet || '';
    if (!magnet && row.desc) {
      try {
        magnet = await withTimeout(TorrentSearchApi.getMagnet(row), 8000, 'getMagnet');
      } catch (e) {
        magnet = '';
      }
    }
    const parsed = magnet ? parseMagnet(magnet) : null;
    return {
      title: row.title || '',
      size: row.size || '',
      site_seeds: Number(row.seeds) || 0,
      site_peers: Number(row.peers) || 0,
      time: row.time || '',
      provider: row.provider || '',
      page: row.desc || '',
      magnet,
      infohash: parsed ? parsed.infohash : null,
      trackers: parsed ? parsed.trackers : []
    };
  });

  // 按 infohash 去重
  const byHash = new Map();
  const noHash = [];
  for (const item of enriched) {
    if (!item.infohash) { noHash.push(item); continue; }
    if (byHash.has(item.infohash)) {
      const kept = byHash.get(item.infohash);
      kept.sources.push({ provider: item.provider, seeds: item.site_seeds, peers: item.site_peers, time: item.time });
      continue;
    }
    byHash.set(item.infohash, {
      ...item,
      sources: [{ provider: item.provider, seeds: item.site_seeds, peers: item.site_peers, time: item.time }]
    });
  }
  const candidates = [...byHash.values()];

  // 做种数探测
  if (args.announce) {
    log('探测 tracker 做种数（单条超时 ' + args.timeout + 'ms）...');
    await mapLimit(candidates, 8, async item => {
      item.probe = await probeTrackers(item.trackers, item.infohash, args.timeout);
      return item;
    });
  } else {
    candidates.forEach(item => { item.probe = { status: 'unknown', seeders: null, leechers: null, trackers: [] }; });
  }

  // 排序：valid 在前按 seeders 降序；unknown 按站点 seeds 降序
  candidates.sort((a, b) => {
    const av = a.probe.status === 'valid' ? 1 : 0;
    const bv = b.probe.status === 'valid' ? 1 : 0;
    if (av !== bv) return bv - av;
    if (av === 1) return b.probe.seeders - a.probe.seeders;
    return b.site_seeds - a.site_seeds;
  });

  const output = {
    ok: true,
    keyword: args.kw,
    total: candidates.length,
    skipped_no_magnet: noHash.length,
    candidates: candidates.slice(0, args.limit).map((c, i) => ({
      rank: i + 1,
      title: c.title,
      size: c.size,
      seeders: c.probe.seeders,
      leechers: c.probe.leechers,
      status: c.probe.status,
      site_seeds: c.site_seeds,
      time: c.time,
      sources: c.sources,
      infohash: c.infohash,
      magnet: c.magnet,
      trackers: c.probe.trackers.filter(t => t.ok).map(t => ({ tracker: t.tracker, seeders: t.seeders, leechers: t.leechers })),
      trackers_failed: c.probe.trackers.filter(t => !t.ok).length
    }))
  };

  if (args.json) {
    process.stdout.write(JSON.stringify(output, null, 2) + '\n');
  } else {
    const lines = output.candidates.map(c => {
      const seeds = c.seeders === null ? '未知' : c.seeders;
      return c.rank + '. ' + c.title + '\n   大小 ' + (c.size || '-') + ' | 做种 ' + seeds + ' | 状态 ' + c.status +
        ' | ' + c.sources.map(s => s.provider).join('/') + '\n   ' + c.magnet;
    });
    process.stdout.write(lines.join('\n\n') + '\n');
  }
}

main().catch(err => {
  process.stderr.write('失败: ' + (err && err.stack ? err.stack : err) + '\n');
  process.exit(1);
});
