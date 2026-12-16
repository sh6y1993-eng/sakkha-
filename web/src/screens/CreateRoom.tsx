import { useEffect, useState } from 'react';

const STAKES = [1000, 5000, 10000];

/**
 * «إنشاء غرفة خاصة» — تُفتح بعد اختيار «تحدي الأصدقاء».
 * الزر الوحيد الفعلي هنا: «إنشاء ودعوة» (ينشئ غرفة حقيقية ويُظهر رمزها في الطاولة) والإغلاق.
 * قيمة اللعب والمفتاح لم تُحدَّد قواعدهما بعد، فتظهر معطّلة بدل أن تكون أزراراً وهمية،
 * ورمز الغرفة يولّده الخادم عند الإنشاء فلا يُعرض رقم مختلق قبله.
 */
export function CreateRoom({ balance, name, busy, onCreate, onJoin, onFriends, onClose }: {
  balance: number; name: string; busy: boolean; onCreate: (stake: number) => void; onJoin: () => void; onFriends: () => void; onClose: () => void;
}) {
  const [stake, setStake] = useState(1000);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="crm-back" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <section className="crm" role="dialog" aria-modal="true" aria-labelledby="crm-t">
        <header className="crm-head">
          <h2 id="crm-t">إنشاء غرفة خاصة</h2>
          <button className="crm-x" aria-label="إغلاق" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </header>
        <div className="crm-body">
          <h3 className="crm-l">قيمة اللعب <small>(رصيدك {balance.toLocaleString('en')})</small></h3>
          <div className="crm-stakes" role="radiogroup" aria-label="قيمة اللعب">
            {STAKES.map((v) => (
              <button key={v} role="radio" aria-checked={stake === v} className={stake === v ? 'on' : ''} disabled={balance < v} onClick={() => setStake(v)}>{v.toLocaleString('en')}</button>
            ))}
          </div>

          <h3 className="crm-l">رمز سري:</h3>
          <div className="crm-row">
            <span className="crm-code" aria-label="يظهر الرمز بعد الإنشاء">····</span>
            <img className="crm-tg" src="/room/toggle.webp" alt="" width="160" height="92" />
          </div>

          <h3 className="crm-l">اللاعبين:</h3>
          <div className="crm-row crm-pl">
            <img src="/room/players.webp" alt="" width="120" height="94" />
            <b lang="en" dir="ltr">1v1</b>
          </div>

          <p className="crm-note">الرهان مبلغ داخل اللعبة فقط: يُخصم من الاثنين عند البدء، والفائز يأخذ الرهانين، والتعادل يرجّعه، ومن يغادر وسط المباراة يخسره. رمز الغرفة يظهر بعد الإنشاء، والمفتاح غير مفعّل حالياً.</p>

          <button className="crm-go" disabled={busy || !name || balance < stake} onClick={() => onCreate(stake)} aria-label="إنشاء ودعوة">
            <img src="/room/create.webp" alt="" />
          </button>
          <div className="crm-links">
            <button onClick={onJoin}>عندي رمز غرفة</button>
            <button onClick={onFriends}>أصدقائي</button>
          </div>
        </div>
      </section>
    </div>
  );
}
