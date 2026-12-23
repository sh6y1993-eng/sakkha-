/**
 * تشغيل محلي للمراجعة اليدوية: واجهة قنبلة القط + المحرك وخدمة الغرف الحقيقيان + مخزن ذاكرة.
 * لا يتصل بـSupabase ولا بأي خدمة خارجية، وكل شيء يُمسح عند إيقافه.
 * كل تبويب متصفح = لاعب مستقل (المعرّف في sessionStorage). للعب من هاتف على الشبكة نفسها: CB_HOST=0.0.0.0
 *   npm run cb:local
 */
import { startCbServer } from './server';

const port = Number(process.env.CB_PORT || 5173);
const s = await startCbServer(port);
console.log(`\nقنبلة القط (محلي): ${s.url}`);
console.log('افتح الرابط في أكثر من تبويب (أو نافذة تصفح خاص) لكل لاعب. أوقف الخادم بـ Ctrl+C.\n');
process.on('SIGINT', async () => { await s.close(); process.exit(0); });
