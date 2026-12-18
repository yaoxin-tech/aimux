/**
 * Level-3 HTTP proxy: forwards to the real API upstream, compressing
 * tool-result blocks inside request message bodies. Responses (including
 * SSE streams) pass through untouched.
 *   - Anthropic /v1/messages: messages[].content[] {type:'tool_result'}
 *   - OpenAI chat: messages[] {role:'tool', content:string}
 */

import http from 'node:http';
import https from 'node:https';
import { compressOutput } from './engine.js';

const SENTINEL = '[aimux';
const MIN_BLOCK_CHARS = 800;

async function compressMessageList(messages, ctx) {
  let touched = 0;
  for (const m of messages || []) {
    if (!m || typeof m !== 'object') continue;
    if (Array.isArray(m.content)) {
      for (const block of m.content) {
        if (block?.type === 'tool_result') {
          touched += await compressToolResult(block, ctx);
        }
      }
    }
    if (m.role === 'tool' && typeof m.content === 'string') {
      const compressed = await maybeCompress(m.content, ctx);
      if (compressed !== null) { m.content = compressed; touched++; }
    }
  }
  return touched;
}

async function compressToolResult(block, ctx) {
  let n = 0;
  if (typeof block.content === 'string') {
    const c = await maybeCompress(block.content, ctx);
    if (c !== null) { block.content = c; n++; }
  } else if (Array.isArray(block.content)) {
    for (const part of block.content) {
      if (part?.type === 'text' && typeof part.text === 'string') {
        const c = await maybeCompress(part.text, ctx);
        if (c !== null) { part.text = c; n++; }
      }
    }
  }
  return n;
}

async function maybeCompress(text, { config, store, project }) {
  if (!text || text.length < MIN_BLOCK_CHARS || text.includes(SENTINEL)) return null;
  const res = await compressOutput({ output: text, host: 'proxy', project, config, store });
  if (res.skipped || res.output === text) return null;
  return res.output;
}

function forward({ upstream, req, body, res }) {
  const url = new URL(req.url, upstream);
  const lib = url.protocol === 'https:' ? https : http;
  const headers = { ...req.headers };
  delete headers.host;
  delete headers['content-length'];
  delete headers['accept-encoding'];
  if (body) headers['content-length'] = Buffer.byteLength(body);

  const up = lib.request(url, { method: req.method, headers }, (upRes) => {
    res.writeHead(upRes.statusCode || 502, upRes.headers);
    upRes.pipe(res);
  });
  up.on('error', (err) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `aimux proxy upstream error: ${err.message}` }));
  });
  if (body) up.write(body);
  up.end();
}

export function startProxy({ upstream, port = 0, host = '127.0.0.1', config, store, project = null }) {
  if (!upstream) throw new Error('proxy requires --upstream <base-url>');
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      let body = chunks.length ? Buffer.concat(chunks).toString('utf8') : null;
      if (req.method === 'POST' && body && /"messages"\s*:/.test(body)) {
        try {
          const json = JSON.parse(body);
          const touched = await compressMessageList(json.messages, { config, store, project });
          if (touched > 0) body = JSON.stringify(json);
        } catch { /* unparseable -> forward original body */ }
      }
      forward({ upstream, req, body, res });
    });
  });
  return new Promise((resolve, reject) => {
    server.on('error', reject);
    server.listen(port, host, () => {
      resolve({ server, url: `http://${host}:${server.address().port}` });
    });
  });
}
