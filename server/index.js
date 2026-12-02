import { createServer as createHttpServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import compression from 'compression';
import express from 'express';
import { WebSocketServer } from 'ws';
import { runRooms } from './rooms.js';
import { openStore } from './storage.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function startServer({ port = Number(process.env.PORT || 3000), host = '0.0.0.0', dev = false, store, now } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(compression({ filter: (req, res) => req.path.endsWith('.glb') || compression.filter(req, res) }));
  const server = createHttpServer(app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  if (store === undefined) {
    try { store = await openStore(); }
    catch { console.warn('Redis 配置不可用，本次进程使用内存。'); }
  }
  const rooms = await runRooms(wss, { store, now });
  app.get('/healthz', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, status: 'ok', hz: 30, rooms: rooms.count, persistence: rooms.persistence });
  });

  let vite;
  if (dev) {
    const { createServer } = await import('vite');
    vite = await createServer({ root, server: { middlewareMode: true, hmr: { server, path: '/vite-hmr' } } });
    app.use(vite.middlewares);
  } else {
    const dist = join(root, 'dist');
    app.use('/assets', express.static(join(dist, 'assets'), { maxAge: '1y', immutable: true }));
    app.use('/models', express.static(join(dist, 'models'), { maxAge: '1h' }));
    app.use('/art', express.static(join(dist, 'art'), { maxAge: '1d' }));
    app.use(express.static(dist, { maxAge: 0 }));
    app.get('/', (_req, res) => res.status(503).send('请先运行 npm run build，或使用 npm run dev。'));
  }

  server.on('upgrade', (req, socket, head) => {
    if (req.url?.split('?')[0] !== '/ws') {
      if (!dev) socket.destroy();
      return;
    }
    const origin = req.headers.origin;
    if (origin) {
      let parsed;
      try { parsed = new URL(origin); } catch { socket.destroy(); return; }
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.host !== req.headers.host) {
        socket.destroy();
        return;
      }
    }
    wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  });

  let closing;
  function close() {
    if (closing) return closing;
    closing = (async () => {
      const flush = rooms.stop();
      const httpClosed = new Promise(done => server.close(done));
      const socketsClosed = new Promise(done => wss.close(done));
      for (const client of wss.clients) client.close(1012, 'Server restarting');
      const force = setTimeout(() => {
        for (const client of wss.clients) client.terminate();
      }, 600);
      try { await Promise.all([flush, httpClosed, socketsClosed, vite?.close()]); }
      finally { clearTimeout(force); }
    })();
    return closing;
  }
  try {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, host, () => { server.off('error', fail); done(); });
    });
  } catch (err) {
    await close();
    throw err;
  }
  return { server, close };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const game = await startServer({ dev: process.argv.includes('--dev') });
  console.info(`Styling网球回战  http://localhost:${game.server.address().port}`);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void game.close());
}
