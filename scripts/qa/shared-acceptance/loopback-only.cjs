// Test process preload only. Never imported by the product or enabled on a deployment.
// Reject outbound Node TCP/TLS, DNS and fetch before connection; browser has its own origin guard.
/* eslint-disable @typescript-eslint/no-require-imports -- Node --require preload must be CommonJS. */
const net = require('node:net');
const dns = require('node:dns');
const tls = require('node:tls');
const dgram = require('node:dgram');
const allowed = host => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);
function deny() { const error = new Error('QA_EGRESS_DENIED'); error.code = 'QA_EGRESS_DENIED'; throw error; }
const {isOwnedTestSocket}=require('../../../src/__tests__/helpers/owned-test-socket.mjs');
const path=require('node:path');
const privateSocket=value=>value===path.join(process.env.QA_OWNED_PG_SOCKET||'/forbidden','.s.PGSQL.5432')&&isOwnedTestSocket(path.dirname(value),process.env.QA_OWNED_PG_SOCKET);
const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const normalized = Array.isArray(args[0]) ? args[0][0] : net._normalizeArgs(args)[0];
  if (normalized.path ? !privateSocket(normalized.path) : !allowed(normalized.host || 'localhost')) deny();
  return connect.apply(this, args);
};
const secureConnect = tls.connect;
tls.connect = function (...args) {
  const normalized = net._normalizeArgs(args)[0];
  if (normalized.path || !allowed(normalized.host || normalized.socket?.remoteAddress || 'localhost')) deny();
  return secureConnect.apply(this, args);
};
// No UDP providers or workers are needed by this app rehearsal.
dgram.createSocket = deny;
for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveTxt', 'resolveSrv', 'resolveNs', 'resolveNaptr', 'resolveSoa', 'reverse']) {
  if (!dns[name]) continue;
  const original = dns[name];
  dns[name] = function (host, ...args) { if (!allowed(host)) deny(); return original.call(this, host, ...args); };
  if (dns.promises[name]) {
    const originalAsync = dns.promises[name];
    dns.promises[name] = async function (host, ...args) { if (!allowed(host)) deny(); return originalAsync.call(this, host, ...args); };
  }
}
const fetch = globalThis.fetch;
globalThis.fetch = function (input, ...args) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!['http:', 'https:'].includes(url.protocol) || !allowed(url.hostname)) deny();
  return fetch(input, ...args);
};
