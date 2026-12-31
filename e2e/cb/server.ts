/** خادم اختبار قنبلة القط: الخدمات الحقيقية (غرف + لعب + محرك) فوق مخزن حقيقي + Vite للواجهة. لا بيانات وهمية. */
import { randomBytes, randomInt } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { dispatch } from '../../supabase/functions/_shared/catbomb/api';
import { CbPlayService } from '../../supabase/functions/_shared/catbomb/play';
import { CbRoomService } from '../../supabase/functions/_shared/catbomb/rooms';
import { CbWalletService } from '../../supabase/functions/_shared/catbomb/wallet';
import { MemoryCbStore } from '../../supabase/functions/_shared/catbomb/store';
import type { CbStore } from '../../supabase/functions/_shared/catbomb/store';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export async function startCbServer(port: number, store: CbStore = new MemoryCbStore()) {
  const rooms = new CbRoomService({
    store, now: () => Date.now(), newId: () => randomBytes(12).toString('hex'), randomInt: (n) => randomInt(n),
  });
  const services = { rooms, play: new CbPlayService(rooms), wallet: new CbWalletService({ store, now: () => Date.now() }) };
  const log: { name: string; uid: string; status: number; body: unknown }[] = [];
  const vite = await createServer({
    configFile: false, root: here('../../web'), envDir: here('.'), logLevel: 'error',
    server: { port, strictPort: true, host: process.env.CB_HOST || 'localhost', fs: { allow: [here('../..')] } },
    optimizeDeps: { entries: ['catbomb.html'] },
    resolve: { alias: { '@cbtransport': here('./harnessTransport.ts') } },
    plugins: [react(), {
      name: 'cb-harness',
      configureServer(server) {
        server.middlewares.use('/__cb', (req, res) => {
          let body = '';
          req.on('data', (c) => (body += c));
          req.on('end', async () => {
            const b = JSON.parse(body);
            const send = (status: number, value: object) => { res.statusCode = status; res.end(JSON.stringify(value)); };
            if (req.url === '/call') {
              const r = await dispatch(services, b.uid, b);
              log.push({ name: b.name, uid: b.uid, status: r.status, body: r.body });
              send(r.status, r.body);
            } else if (req.url === '/xp' && store instanceof MemoryCbStore) {
              const rows = [...store.docs].filter(([k]) => k.startsWith('cbXp/') && k.endsWith(`/${b.uid}`)).map(([, v]) => v as { xp: number });
              send(200, { data: { cb: rows.reduce((n, r) => n + r.xp, 0), sakkha: 0 } });
            } else send(404, { message: 'مسار غير معروف' });
          });
        });
      },
    }],
  });
  await vite.listen();
  return { store, rooms, services, log, url: `http://localhost:${port}/catbomb.html`, close: () => vite.close() };
}
