import { useState } from 'react';
import {
  CONSECUTIVE_TIMEOUTS_TO_WITHDRAW, HAND_SIZE, MAX_PLAYERS, MIN_PLAYERS, NOPE_WINDOW_MS, REINSERT_MS, TURN_MS, XP_COMPLETED, XP_WIN,
  BOT_HARD_FROM_XP, BOT_MEDIUM_FROM_XP, BOT_XP_DAILY_CAP, BOT_XP_WIN, BOT_XP_COMPLETED,
} from '../../../../supabase/functions/_shared/catbomb/constants';
import { Avatar, Dialog, avatarColor } from '../components/Common';
import { CardFace } from '../components/CardFace';
import { loadProfile, saveProfile } from '../useCatBomb';
import type { CbApp } from '../useCatBomb';

const invited = (new URLSearchParams(location.search).get('cb') ?? '').toUpperCase().slice(0, 5);
const sec = (ms: number) => `${ms / 1000} ثانية`;

export function Rules({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="قواعد فجّرها" onClose={onClose}>
      <ul className="cb-rules">
        <li>من {MIN_PLAYERS} إلى {MAX_PLAYERS} لاعبين. كل لاعب يبدأ بـ{HAND_SIZE} بطاقات وكرت تفكيك واحد.</li>
        <li>في رزمة السحب قنابل عددها أقل من عدد اللاعبين الأحياء بواحد. آخر لاعب يبقى حياً يفوز.</li>
        <li>في دورك العب ما تشاء من بطاقات الفعل، ثم <b>اسحب</b> بطاقة لتنهي دورك.</li>
        <li>سحبت قنبلة وعندك كرت تفكيك؟ تفكّها، ثم تعيدها سراً للرزمة في المكان الذي تختاره خلال {sec(REINSERT_MS)}. بلا تفكيك تخرج من اللعب.</li>
        <li><b>عدّيها ودبّلها</b>: تنهي دورك بلا سحب، ويلعب اللاعب التالي دورين. <b>فوّتها</b>: تنهي دورك بلا سحب. <b>خلّطها</b>: تخلط الرزمة. <b>لمحة</b>: تشوف أعلى ثلاث بطاقات سراً.</li>
        <li><b>اهدا على نفسك</b>: تلغي بطاقة لعبها غيرك. يمكن الرد على الرد، وتُحسم النتيجة بعد {sec(NOPE_WINDOW_MS)} من آخر بطاقة. الرد بعدد فردي يُلغي الفعل.</li>
        <li>زوج من القطة نفسها: تسرق بطاقة عشوائية من لاعب تختاره.</li>
        <li>مهلة الدور {sec(TURN_MS)}. إن انتهت تُسحب لك بطاقة تلقائياً، وبعد {CONSECUTIVE_TIMEOUTS_TO_WITHDRAW} مهلات متتالية تنسحب.</li>
        <li>الخبرة: الفائز {XP_WIN}، ومن أكمل المباراة دون انسحاب {XP_COMPLETED}، والمنسحب 0.</li>
        <li>ضد البوت: الصعوبة من مجموع خبرتك (سهل أقل من {BOT_MEDIUM_FROM_XP}، متوسط حتى {BOT_HARD_FROM_XP - 1}، صعب من {BOT_HARD_FROM_XP}). البوت يلعب بقواعدنا نفسها ولا يرى أوراقك. الخبرة ضده: الفائز {BOT_XP_WIN}، ومن أكمل {BOT_XP_COMPLETED}، وبحد أقصى {BOT_XP_DAILY_CAP} كل 24 ساعة.</li>
      </ul>
      <div className="cb-fan" aria-hidden="true">
        {(['cat_dalla', 'cat_ghutra', 'cat_pearl', 'cat_ship'] as const).map((c) => <CardFace key={c} type={c} small />)}
      </div>
      <div className="cb-row"><button className="cb-btn gold" onClick={onClose}>فهمت</button></div>
    </Dialog>
  );
}

export function Home({ app, onExit }: { app: CbApp; onExit?: () => void }) {
  const init = loadProfile();
  const [name, setName] = useState(init.name);
  const [avatar, setAvatar] = useState(init.avatar);
  const [code, setCode] = useState(invited);
  const [rules, setRules] = useState(false);
  const [err, setErr] = useState('');
  const total = app.xp ? app.xp.cb + app.xp.sakkha : null;

  const valid = () => {
    if (!name.trim()) { setErr('اكتب اسمك أولاً.'); return false; }
    setErr(''); saveProfile({ name: name.trim(), avatar });
    return true;
  };
  return (
    <main className="cb-home" data-testid="cb-home">
      <h1 className="cb-title">فجّرها</h1>
      <p className="cb-sub">لعبة ديوانية بين الأصدقاء: اسحب بحذر، ولا تخلّي القطة تنفجر فيك.</p>

      <label className="cb-field">
        <span>اسمك في اللعبة</span>
        <input data-testid="cb-name" value={name} maxLength={20} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </label>
      <fieldset className="cb-avatars">
        <legend>صورتك</legend>
        {Array.from({ length: 10 }, (_, i) => (
          <label key={i} className={avatar === i ? 'on' : ''} style={{ ['--c' as string]: avatarColor(i) }}>
            <input type="radio" name="avatar" checked={avatar === i} onChange={() => setAvatar(i)} aria-label={`صورة ${i + 1}`} />
            <Avatar index={i} name={name || '؟'} size={38} />
          </label>
        ))}
      </fieldset>
      {err && <p className="cb-err" role="alert">{err}</p>}

      <div className="cb-menu">
        <button className="cb-btn gold" data-testid="cb-create" disabled={app.busy} onClick={() => valid() && void app.create(name.trim(), avatar)}>إنشاء غرفة</button>
        <button className="cb-btn" data-testid="cb-solo" disabled={app.busy} onClick={() => valid() && void app.createBot(name.trim(), avatar)}>العب ضد البوت</button>
        <p className="cb-note cb-solo-note">صعوبة البوت تتحدد من خبرتك: سهل، متوسط، أو صعب. خبرة هذه المباريات مخفّضة وبسقف يومي.</p>
        <div className="cb-join">
          <label className="cb-field">
            <span>رمز الغرفة</span>
            <input data-testid="cb-join-code" className="cb-code-in" value={code} maxLength={5} placeholder="K4821" dir="ltr" autoComplete="off"
              onChange={(e) => setCode(e.target.value.toUpperCase())} />
          </label>
          <button className="cb-btn" data-testid="cb-join" disabled={app.busy || !code.trim()} onClick={() => valid() && void app.join(name.trim(), code, avatar)}>ادخل</button>
        </div>
        <button className="cb-btn quiet" onClick={() => setRules(true)}>قواعد اللعبة</button>
        {onExit && <button className="cb-btn quiet" data-testid="cb-exit" onClick={onExit}>الرجوع إلى صكّها</button>}
      </div>
      {total !== null && <p className="cb-note" data-testid="cb-xp">خبرتك المشتركة مع صكّها: {total} (فجّرها {app.xp!.cb})</p>}
      {rules && <Rules onClose={() => setRules(false)} />}
    </main>
  );
}
