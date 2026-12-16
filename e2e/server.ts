/** خادم اختباري: GameService الحقيقي فوق مخزن في الذاكرة + Vite. */
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { dispatch } from '../supabase/functions/_shared/api';
import { GameService } from '../supabase/functions/_shared/service';
import { MemoryStore } from '../supabase/tests/memoryStore';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export async function startServer(port: number) {
  const store = new MemoryStore();
  const service = new GameService({
    store, now: () => Date.now(), newId: () => randomBytes(12).toString('hex'), randomInt: (n) => randomInt(n),
  });
  const vite = await createServer({
    configFile: false, root: here('../web'), envDir: here('.'), logLevel: 'error',
    server: { port, strictPort: true, fs: { allow: [here('..')] } },
    resolve: { alias: { '@backend': here('./harnessBackend.ts') } },
    plugins: [react(), {
      name: 'harness',
      configureServer(server) {
        server.middlewares.use('/__test', (req, res) => {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', async () => {
            const b = JSON.parse(body);
            const send = (status: number, value: object) => { res.statusCode = status; res.end(JSON.stringify(value)); };
            try {
              if (req.url === '/call') { const r = await dispatch(service, b.uid, b); send(r.status, r.body); }
              else if (req.url === '/beat') { store.docs.set(b.path, { at: Date.now() }); send(200, {}); }
              else {
                const data = b.list
                  ? [...store.docs].filter(([k]) => k.startsWith(`${b.path}/`)).map(([, v]) => v)
                  : store.docs.get(b.path);
                send(200, { data });
              }
            } catch (e) { send(400, { message: (e as Error).message }); }
          });
        });
      },
    }],
  });
  await vite.listen();
  return { store, url: `http://localhost:${port}`, close: () => vite.close() };
}
