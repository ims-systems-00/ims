// Live, real-time updates for iMS OS. Two parts: the client refreshes what an action changed the moment the save
// succeeds, and the server pushes changes to every open screen over the live stream.
// Found on 4 Dec 2026: /api/v1/live-compliance/stream never delivers a first event ("Live feed offline"), so screens
// fall back to a 60-second poll, and saves do not refresh the action centre, sidebar or rating.

// ---------- 1. Client: refresh everything an action touches, as soon as the save succeeds ----------
// Install once where the QueryClient is created. Every mutation (create/update/delete/record/complete) in any module
// then refreshes the action centre, live compliance, the sidebar badges, the rating and that module's own queries.
export const LIVE_KEYS = [['live-compliance'], ['nav-summary'], ['relyable'], ['dashboard'], ['stats'], ['notifications']];
export function moduleFromUrl(url = '') { const m = String(url).match(/\/api\/v1\/([a-z-]+)/); return m ? m[1] : null; }
export function keysToRefresh(url) { const mod = moduleFromUrl(url); return [...LIVE_KEYS, ...(mod ? [[mod], [mod.replace(/s$/, '')]] : [])]; }
/*
  import { QueryClient, MutationCache } from '@tanstack/react-query';
  import { keysToRefresh } from './fixes/realtime.js';
  const queryClient = new QueryClient({
    mutationCache: new MutationCache({
      onSuccess: (_data, _vars, _ctx, mutation) => {
        const url = mutation.options.meta?.url;                         // set meta: { url } on each useMutation, or:
        for (const k of keysToRefresh(url)) queryClient.invalidateQueries({ queryKey: k });
      },
    }),
  });
  // Without meta, refresh the live keys on every mutation: for (const k of LIVE_KEYS) queryClient.invalidateQueries({ queryKey: k });
*/

// ---------- 2. Client: show live status honestly ----------
// "online" only after the server's first event; "reconnecting" during back-off; "offline" after 401/403/404.
export function streamState({ connected, lastEventAt, error, now = Date.now() }) {
  if (error && [401, 403, 404].includes(error.status)) return { state: 'offline', label: 'Live feed off. Figures refresh every minute', poll: 60000 };
  if (connected && lastEventAt && now - lastEventAt < 45000) return { state: 'live', label: 'Live', poll: 300000 };
  return { state: 'reconnecting', label: 'Reconnecting… figures refresh every minute', poll: 60000 };
}

// ---------- 3. Server: the stream (Node/Express reference) ----------
// The current stream request stays open but no bytes reach the browser. Usual causes, all fixed below:
//   a proxy buffering the response (nginx, CloudFront, compression middleware), no event sent on connect, no heartbeat.
export function sseHandler({ subscribe, heartbeatMs = 15000 }) {
  return (req, res) => {
    res.status(200).set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no', // nginx: do not buffer
    });
    res.flushHeaders?.();
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send('connected', { at: new Date().toISOString() }); // the client marks the feed "Live" on this first event
    const beat = setInterval(() => res.write(`: ping ${Date.now()}\n\n`), heartbeatMs);
    const unsubscribe = subscribe(req.tenantId, (event, data) => send(event, data)); // tenant-scoped: never another org's events
    req.on('close', () => { clearInterval(beat); unsubscribe(); });
  };
}
// Mount it BEFORE compression middleware, or exclude it: app.use(compression({ filter: (req, res) => !/stream$/.test(req.path) && compression.filter(req, res) }))

// ---------- 4. Server: publish an event after every write ----------
// Call after the database write commits, in every module's create/update/delete/record/complete handler.
// The client already handles these event names (seen in the live bundle).
export function afterWrite(bus, { tenantId, module, clauses = [], reevaluate }) {
  const changed = reevaluate ? reevaluate(tenantId, clauses) : []; // re-run the clause checks for this module (see REEVALUATE in actions.js)
  for (const c of changed) bus.publish(tenantId, 'clause.status.changed', c);
  bus.publish(tenantId, 'module.summary.changed', { modules: [module] });
  bus.publish(tenantId, 'health.updated', { module });
  bus.publish(tenantId, 'activity.created', { module });
}

/* ---------- 5. Infrastructure ----------
nginx (if used in front of the API):
  location /api/v1/live-compliance/stream {
    proxy_pass http://api;
    proxy_http_version 1.1;
    proxy_set_header Connection '';
    proxy_buffering off;
    proxy_cache off;
    gzip off;
    proxy_read_timeout 1h;
  }
AWS:
  - ALB idle timeout above the heartbeat (e.g. 120 s); heartbeat 15 s keeps the connection open.
  - CloudFront: a behaviour for /api/v1/live-compliance/stream with caching disabled (CachingDisabled policy),
    compression off, all headers/cookies forwarded (AllViewer origin request policy), origin read timeout 60 s+.
    If CloudFront still buffers, route the stream to the ALB directly (e.g. live.ims-os.com) with CORS for app.ims-os.com.
  - More than one API instance: publish events through Redis pub/sub (or SNS/SQS) so a write on instance A reaches a
    browser connected to instance B.
*/
