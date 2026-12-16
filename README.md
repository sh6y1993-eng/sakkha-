# صَكّها | SAKKHA

لعبة ورق كويتية أونلاين للاعبين (1 ضد 1). «غطّ أرقامك.. وصكّ خصمك!»

React + TypeScript + Vite في الواجهة، و**Supabase**: دالة Edge Function (`game`) هي المصدر الوحيد لحالة المباراة، وPostgres بسياسات RLS، وAuth بدخول مجهول، وRealtime للمزامنة.

> **الحالة:** منشور على Supabase ونجح الفحص الحي من Node ومن متصفحين. لم يُجرَّب على أجهزة حقيقية بعد. راجع `docs/TESTING.md`.

## القواعد المعتمدة

| الموضوع | القرار |
|---|---|
| توزيع الأرقام (35) | أربع نسخ من 1 إلى 8، وثلاث من 9 |
| الخاصة (9) | جوكر 2، حرق 3، حماية 2، قاتل الجوكر 2 |
| JOKER وBURN | يُحتفظ بهما في اليد |
| استخدام بطاقة خاصة | بطاقة واحدة **بدلاً من** السحب |
| رقم فوق جوكر | مكرر: خسارة ويُزال الجوكر |
| الحرق | الأرقام فقط، لا يصيب الجوكر |
| آخر ورقة | تنتهي المباراة فوراً بعد تنفيذ أثرها |
| يد الخصم | يظهر العدد فقط |

لتغيير توزيع الأرقام عدّل `NUMBER_DISTRIBUTION` في `supabase/functions/_shared/engine/deck.ts` (المجموع 35)، وحدّث اختباره وجدول القواعد في هذا الملف.

### افتراضات تحتاج موافقتك
لم ترد في الوصف الأصلي ولم تُسأل عنها:
1. البادئ يُختار عشوائياً، في كل إعادة أيضاً.
2. مغادرة لاعب أثناء المباراة تنهيها **بلا فائز** ولا تُسجّل في الإحصاءات.
3. لا مهلة زمنية للدور ولا لقرار الحماية. المباراة تنتظر اللاعب المنقطع.
4. لا حد لعدد البطاقات في اليد.
5. توقّف المباراة لقرار الحماية يكشف للمهاجم أن خصمه يملك SHIELD.

## التشغيل

المتطلبات: Node 22.

```bash
npm install
npm test          # محرك القواعد ومنطق الخادم
npm run test:e2e  # مباراة كاملة في متصفحين (خادم اختباري). مرة واحدة: npx playwright-core install chromium
TEST_DATABASE_URL=postgresql://USER@localhost:5432/postgres npm run test:db   # يحتاج Postgres وpsql
npm run test:live # مباراة على مشروع Supabase الحقيقي. يحتاج web/.env.local
npm run dev       # يحتاج web/.env.local
```

`test:db` ينشئ قاعدة `sakkha_test` ويحذفها إن وُجدت، فلا توجّهه إلى خادم فيه بياناتك.

## إعداد Supabase

1. في [supabase.com/dashboard](https://supabase.com/dashboard) أنشئ منظمة (Organization) ثم مشروعاً. الخطة المجانية تكفي للتجربة، لكنها توقف المشروع بعد أسبوع خمول.
2. Authentication ← فعّل **Anonymous sign-ins**.
3. من مجلد المشروع:
   ```bash
   npx supabase login
   npx supabase link --project-ref YOUR_PROJECT_REF
   npm run deploy:db         # الجداول والصلاحيات
   npm run deploy:function   # دالة game
   ```
4. انسخ `web/.env.example` إلى `web/.env.local` وضع رابط المشروع ومفتاح **publishable**. لا تضع مفتاح secret في الواجهة.
5. `npm run dev` وجرّب بنافذة عادية وأخرى خاصة.

## استضافة الواجهة

Supabase لا تستضيف الواجهة. ارفعها على Vercel أو Netlify أو Cloudflare Pages:
- أمر البناء: `npx vite build --config web/vite.config.ts`
- مجلد الناتج: `web/dist`
- متغيرا البيئة: `VITE_SUPABASE_URL` و`VITE_SUPABASE_PUBLISHABLE_KEY`

## البنية

```
supabase/functions/_shared/engine/  قواعد اللعبة (دوال نقية)
supabase/functions/_shared/         الغرف والحركات، وربط Postgres
supabase/functions/game/            دالة الخادم
supabase/migrations/                الجداول وسياسات RLS
supabase/tests/                     الاختبارات
web/src/                            الواجهة
e2e/                                اختبار المتصفحين (لا يدخل في النشر)
```

## البيانات

| الجدول | المحتوى | من يقرأ |
|---|---|---|
| `users` | الاسم | صاحبه |
| `rooms` و`presence` | الغرفة والاتصال | لاعبا الغرفة |
| `matches` | اللوحات والدور والنتيجة والبطاقات المستهلكة | اللاعبان |
| `hands` | بطاقات اليد | صاحبها |
| `match_events` | سجل الحركات | اللاعبان |
| `player_stats` | الإحصاءات | صاحبها |
| `match_secrets` | **ترتيب الرزمة** والحالة الكاملة | لا أحد من العملاء |
| `matchmaking` | غرفة تنتظر خصماً | لا أحد من العملاء |

العميل لا يكتب شيئاً سوى نبضة اتصاله. الدنانير نقاط داخل اللعبة وليست مدفوعات.

المزامنة عبر Realtime، مع إعادة قراءة كل 5 ثوانٍ احتياطاً.


## الربط مع GitHub وVercel

- **GitHub:** مستودع خاص `sakkha`. ملف `.github/workflows/ci.yml` يشغّل الاختبارات والبناء عند كل دفع. لا يُرفع `.env.local` ولا ملفات zip (مستثناة في `.gitignore`).
- **Vercel:** يقرأ `vercel.json` (البناء `npm run build`، المخرجات `web/dist`، وإعادة توجيه المسارات إلى `index.html`).
  أضف في إعدادات المشروع متغيرات البيئة `VITE_SUPABASE_URL` و`VITE_SUPABASE_PUBLISHABLE_KEY` و`VITE_SUPABASE_FUNCTION_REGION`.
  النشر التلقائي من الفرع `main` **متوقف** (`git.deploymentEnabled.main=false`) حتى لا يصل شيء إلى الإنتاج دون موافقة؛ فروع المعاينة تُنشر تلقائياً.
- **الخادم:** يبقى دالة Supabase `game`؛ لا يمر نشرها عبر GitHub أو Vercel.
- **Render:** غير مستخدم حالياً.
