import { useState } from 'react';
import type { CbApp } from '../useCatBomb';
import { Avatar, Dialog } from '../components/Common';
import { itemsOf, SLOT_AR, titleText } from '../shop';
import type { ShopSlot } from '../shop';
import coin from '../assets/home/coin.webp';

const SLOTS: ShopSlot[] = ['back', 'pic', 'frame', 'title'];

function Preview({ slot, id, name }: { slot: ShopSlot; id: string; name: string }) {
  if (slot === 'back') return <span className={`cb-card back small bk-${id.slice(5)}`} aria-hidden="true" />;
  if (slot === 'pic') return <Avatar index={0} name={name} size={52} pic={id} />;
  if (slot === 'frame') return <Avatar index={3} name="ص" size={52} frame={id} />;
  return <b className="cb-title-chip">{titleText(id)}</b>;
}

/** المتجر: مظاهر شكلية فقط (لا أثر على قواعد اللعب). السعر والملكية والخصم من الخادم، والعميل يرسل اسم العنصر فقط. */
export function Store({ app, onClose }: { app: CbApp; onClose: () => void }) {
  const [slot, setSlot] = useState<ShopSlot>('back');
  const w = app.wallet;
  return (
    <Dialog title="المتجر" onClose={onClose}>
      <p className="cb-store-bal" data-testid="cb-store-coins"><img src={coin} alt="" width="26" height="26" /> رصيدك: <b>{w ? w.coins : '…'}</b> عملة</p>
      {w?.dailyReady && (
        <button className="cb-btn gold" data-testid="cb-store-daily" disabled={app.busy} onClick={() => void app.claimDaily()}>استلم مكافأة اليوم +{w.dailyAmount}</button>
      )}
      <div className="cb-tabs" role="tablist" aria-label="أقسام المتجر">
        {SLOTS.map((s) => (
          <button key={s} role="tab" aria-selected={slot === s} className={slot === s ? 'on' : ''} data-testid={`cb-store-tab-${s}`} onClick={() => setSlot(s)}>{SLOT_AR[s]}</button>
        ))}
      </div>
      {app.error && <p className="cb-err" role="alert">{app.error}</p>}
      <ul className="cb-shop" aria-label={SLOT_AR[slot]}>
        {itemsOf(slot).map((it) => {
          const owned = !!w?.items.includes(it.id);
          const on = w?.equipped[slot] === it.id;
          const missing = w ? it.price - w.coins : it.price;
          return (
            <li key={it.id} data-testid={`cb-item-${it.id}`} className={on ? 'on' : ''}>
              <Preview slot={slot} id={it.id} name={it.name} />
              <span className="nm">{it.name}</span>
              {!owned && <span className="pr"><img src={coin} alt="" width="18" height="18" />{it.price}</span>}
              {!w ? <button className="cb-btn small" disabled>…</button>
                : owned
                  ? on
                    ? <button className="cb-btn small quiet" data-testid={`cb-unequip-${it.id}`} disabled={app.busy} onClick={() => void app.equipItem(slot, null)}>إزالة</button>
                    : <button className="cb-btn small emerald" data-testid={`cb-equip-${it.id}`} disabled={app.busy} onClick={() => void app.equipItem(slot, it.id)}>جهّز</button>
                  : <button className="cb-btn small gold" data-testid={`cb-buy-${it.id}`} disabled={app.busy || missing > 0} onClick={() => void app.buyItem(it.id)}>
                    {missing > 0 ? `ينقصك ${missing}` : 'شراء'}
                  </button>}
            </li>
          );
        })}
      </ul>
      <button className="cb-btn quiet" onClick={onClose}>إغلاق</button>
    </Dialog>
  );
}
