#!/usr/bin/env node
// يتحقق من ثبات الملفات المحمية (محرك صكّها وخدمتها وترحيلاتها) بمقارنة بصمات SHA-256 (أول 12 خانة).
// تشغيل: node scripts/check-protected.mjs   — يخرج بالرمز 1 عند أي اختلاف. لا يعدّل شيئاً.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED = {
  'supabase/functions/_shared/engine/ai.ts': '58d6d9ca1865',
  'supabase/functions/_shared/engine/deck.ts': '3c888de0e89b',
  'supabase/functions/_shared/engine/engine.ts': '84184fc0193d',
  'supabase/functions/_shared/engine/table.ts': '719efd009633',
  'supabase/functions/_shared/engine/types.ts': '838a4a2fd72f',
  'supabase/functions/_shared/engine/view.ts': '968ecf6e6179',
  'supabase/functions/_shared/service.ts': 'd5cee622078a',
  'supabase/functions/_shared/api.ts': '750d08ef2453',
  'supabase/functions/_shared/pgStore.ts': '3aeca1943871',
  'supabase/functions/_shared/store.ts': 'd4d174f5d383',
  'supabase/functions/game/index.ts': 'dec80fe8a278',
  'supabase/migrations/20261213000000_sakkha.sql': '709b2e846ad9',
  'supabase/migrations/20261215000000_social.sql': '6076b67f4849',
};

let bad = 0;
for (const [file, want] of Object.entries(EXPECTED)) {
  let got = 'MISSING';
  try {
    got = createHash('sha256').update(readFileSync(join(root, file))).digest('hex').slice(0, 12);
  } catch { /* مفقود */ }
  const ok = got === want;
  if (!ok) bad++;
  console.log(`${ok ? 'OK  ' : 'DIFF'} ${got} ${file}${ok ? '' : `  (المتوقع ${want})`}`);
}
console.log(bad ? `\nفشل: ${bad} ملف محمي تغيّر` : `\nنجح: ${Object.keys(EXPECTED).length} ملفاً محمياً بلا أي تغيير`);
process.exit(bad ? 1 : 0);
