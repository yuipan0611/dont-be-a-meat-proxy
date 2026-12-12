import { createHash } from 'node:crypto';
import { parseControl } from '../lifecycle/protocol.mts';
import { readBoundedJSON } from '../../web/scripts/map-summary.ts';

const maxRequest = 256 * 1024;
const maxReply = 2 * 1024 * 1024;
const sessionLifetime = 4 * 60 * 60_000;
const agentPattern = /^[A-Za-z][A-Za-z0-9_-]{1,63}$/;
const tools = new Map([
  ['register_agent', 'name'],
  ['send_message', 'sender_name'],
  ['fetch_inbox', 'agent_name'],
  ['fetch_inbox_events', 'agent_name'],
  ['mark_message_read', 'agent_name'],
  ['acknowledge_message', 'agent_name'],
]);
const handshake = new Set(['initialize', 'notifications/initialized', 'ping', 'tools/list']);

function send(res, status, body?, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(body === undefined ? undefined : JSON.stringify(body));
}

function permits(request, agents, project) {
  if (handshake.has(request.method)) return true;
  if (request.method === 'resources/read') {
    const uri = request.params?.uri;
    return typeof uri === 'string' &&
      /^resource:\/\/message\/[1-9][0-9]*$/.test(uri.split('?')[0]) &&
      uri.endsWith('?project=' + encodeURIComponent(project)) &&
      uri.indexOf('?') === uri.lastIndexOf('?');
  }
  if (request.method !== 'tools/call') return false;
  const { name, arguments: args } = request.params ?? {};
  const identityField = tools.get(name);
  const actor = args?.[identityField];
  if (!identityField || args?.project_key !== project || !agents.has(actor)) return false;
  if (name !== 'send_message') return true;
  if (args.bcc?.length) return false;
  if (args.topic !== 'control') return true;
  const control = parseControl(args.body_md);
  return control?.agent === actor &&
    (control.recipient_agent === undefined || control.recipient_agent === actor) &&
    !['auto.on', 'auto.off', 'result'].includes(control.event_type);
}

async function rpcResult(upstream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of upstream.body) {
    size += chunk.length;
    if (size > maxReply) throw new Error('Mail reply exceeds the limit');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (!upstream.headers.get('content-type')?.includes('text/event-stream')) return JSON.parse(text);
  const event = text.split(/\r?\n/).findLast(line => line.startsWith('data:'));
  return JSON.parse(event.slice(5).trim());
}

function mayRead(result, agents) {
  const contents = result.result?.contents;
  if (!Array.isArray(contents) || contents.length !== 1 || typeof contents[0].text !== 'string') return false;
  const message = JSON.parse(contents[0].text);
  if (agents.has(message.from)) return true;
  return !message.bcc?.length && [message.to, message.cc].some(recipients =>
    Array.isArray(recipients) && recipients.some(agent => agents.has(agent)));
}

/** Opt-in member MCP endpoint; operations still run on the native Mail backend. */
export function createMailIngress({ registry, groupId, upstreamUrl, upstreamKey, fetchImpl = fetch, now = Date.now }: {
  registry: any, groupId: string, upstreamUrl: string, upstreamKey: string, fetchImpl?: (url: any, options?: any) => Promise<any>, now?: () => number,
}) {
  if (!/^[a-z][a-z0-9-]{1,62}$/.test(groupId)) throw new Error('Invalid Mail group');
  const upstream = new URL(upstreamUrl);
  if (!['http:', 'https:'].includes(upstream.protocol) || upstream.username || upstream.password ||
      upstream.pathname !== '/mcp/' || upstream.search || upstream.hash || !upstreamKey) throw new Error('Invalid Mail upstream');
  const project = '/data/projects/' + groupId;
  const bindings = new Map();

  return async (req, res) => {
    const token = /^Bearer ([^\s]{1,4096})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return send(res, 401, { error: 'Device authorization required' });
    const digest = createHash('sha256').update(token).digest('hex');
    let principal;
    try { principal = await registry.lookupMail(digest); }
    catch { return send(res, 503, { error: 'Device registry unavailable' }); }
    if (principal?.groupId !== groupId || !principal.memberId || !Array.isArray(principal.agents)) {
      return send(res, 401, { error: 'Device authorization required' });
    }
    const agents = new Set(principal.agents.filter(name => typeof name === 'string' && agentPattern.test(name)));
    if (req.url !== '/mcp/') return send(res, 404, { error: 'Unknown Mail endpoint' });
    if (req.method !== 'POST') return send(res, 405, { error: 'Only POST is supported' });
    if (req.headers['content-type']?.split(';')[0] !== 'application/json') return send(res, 415, { error: 'JSON is required' });
    let request;
    try { request = await readBoundedJSON(req, maxRequest); }
    catch (error) { return send(res, error.status ?? 400, { error: 'Invalid JSON-RPC body' }); }
    if (request?.jsonrpc !== '2.0' || typeof request.method !== 'string') return send(res, 400, { error: 'Invalid JSON-RPC request' });
    const isInit = request.method === 'initialize';
    const id = req.headers['mcp-session-id'];
    const time = now();
    for (const [session, binding] of bindings) if (binding.until <= time) bindings.delete(session);
    const binding = bindings.get(id);
    if ((!isInit && (binding?.digest !== digest || binding?.memberId !== principal.memberId)) || (isInit && id)) {
      return send(res, 403, { error: 'Mail session does not belong to this device' });
    }
    if (isInit && bindings.size >= 4096) return send(res, 503, { error: 'Mail sessions are full' });
    if (!permits(request, agents, project)) return send(res, 403, { error: 'This device cannot perform that Mail operation' });
    const headers = { authorization: 'Bearer ' + upstreamKey, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream' };
    if (id) headers['mcp-session-id'] = id;
    try {
      const reply = await fetchImpl(upstream, { method: 'POST', headers, body: JSON.stringify(request),
        redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (!reply.ok) return send(res, 502, { error: 'Mail refused the upstream request' });
      if (reply.status === 202 || reply.status === 204) return send(res, reply.status);
      const result = await rpcResult(reply);
      if (result.jsonrpc !== '2.0' || result.id !== request.id) throw new Error('Invalid Mail reply');
      if (isInit && !result.error) {
        const session = reply.headers.get('mcp-session-id');
        if (!session || bindings.has(session)) throw new Error('Invalid Mail session');
        bindings.set(session, { digest, memberId: principal.memberId, until: time + sessionLifetime });
        return send(res, 200, result, { 'mcp-session-id': session });
      }
      if (request.method === 'resources/read' && (result.error || !mayRead(result, agents))) {
        return send(res, 403, { error: 'Message does not belong to an Agent on this device' });
      }
      if (request.method === 'tools/list' && Array.isArray(result.result?.tools)) {
        result.result.tools = result.result.tools.filter(tool => tools.has(tool.name));
      }
      return send(res, 200, result);
    } catch {
      return send(res, 502, { error: 'Mail service is unavailable' });
    }
  };
}
