import { titleText } from '../shop';
import { Avatar } from '../components/Common';
import type { CbApp } from '../useCatBomb';

export function End({ app }: { app: CbApp }) {
  const v = app.view!;
  const m = v.match!;
  const res = m.result!;
  const uid = app.uid!;
  const name = (u: string) => v.players.find((p) => p.uid === u)?.name ?? 'لاعب';
  const avatar = (u: string) => v.players.find((p) => p.uid === u)?.avatar ?? 0;
  const cos = (u: string) => v.players.find((p) => p.uid === u)?.cos;
  const mine = res.outcomes[uid];
  const void_ = res.status === 'void';
  const asked = v.players.find((p) => p.uid === uid)?.rematch ?? false;
  const waiting = v.players.filter((p) => !p.rematch).map((p) => p.name);
  const ordered = [...m.players].sort((a, b) => (a.uid === res.winner ? -1 : b.uid === res.winner ? 1 : (b.exitIndex ?? 0) - (a.exitIndex ?? 0)));

  return (
    <main className="cb-end" data-testid="cb-end">
      <h1 data-testid="cb-result">
        {void_ ? 'أُلغيت المباراة' : res.winner === uid ? 'فزت!' : `الفائز: ${name(res.winner!)}`}
      </h1>
      <p className="cb-note">
        {void_ ? 'انقطع جميع اللاعبين مدة طويلة، فلا فوز ولا خسارة ولا خبرة لأحد.'
          : mine && res.winner !== uid ? (mine.withdrew ? 'انسحبت من المباراة، فلا خبرة لك.' : `أكملت المباراة وحصلت على ${mine.xp} خبرة.`) : ''}
        {!void_ && !res.xpEligible ? ' لا خبرة للفائز: انسحب كل خصومه بلا أن تُقصي قنبلة أحداً.' : ''}
      </p>
      <ul className="cb-results" aria-label="النتائج">
        {ordered.map((p) => {
          const o = res.outcomes[p.uid];
          return (
            <li key={p.uid} className={p.uid === res.winner ? 'win' : ''} data-testid={`res-${name(p.uid)}`}>
              <Avatar index={avatar(p.uid)} name={name(p.uid)} size={36} pic={cos(p.uid)?.pic} frame={cos(p.uid)?.frame} />
              <b>{name(p.uid)}{p.uid === uid ? ' (أنت)' : ''}{cos(p.uid)?.title && <small className="cb-ttl">{titleText(cos(p.uid)!.title)}</small>}</b>
              <span className="cb-meta">
                {void_ ? 'ملغاة' : p.uid === res.winner ? 'الفائز' : o.withdrew ? 'انسحب' : p.status === 'bomb' ? 'انفجرت عنده' : 'أكمل'}
              </span>
              <span className="xp">{void_ ? '—' : `+${o.xp} خبرة`}</span>
            </li>
          );
        })}
      </ul>
      {v.solo && !void_ && <p className="cb-note" data-testid="cb-solo-xp">ضد البوت الخبرة مخفّضة وبسقف يومي{mine && mine.xp === 0 && !mine.withdrew ? '، وقد بلغت سقف اليوم فلا خبرة هنا' : ''}.</p>}
      {app.xp && <p className="cb-note" data-testid="cb-xp-total">خبرتك المشتركة مع صكّها: {app.xp.cb + app.xp.sakkha}</p>}
      <div className="cb-row">
        <button className={`cb-btn ${asked ? '' : 'gold'}`} data-testid="cb-rematch" disabled={app.busy || v.players.length < 2} onClick={() => void app.rematch(!asked)}>
          {asked ? 'تراجع عن الإعادة' : 'إعادة المباراة'}
        </button>
        <button className="cb-btn quiet" data-testid="cb-leave" disabled={app.busy} onClick={() => void app.leave()}>غادر الغرفة</button>
      </div>
      {asked && waiting.length > 0 && <p className="cb-note" role="status">بانتظار: {waiting.join('، ')}</p>}
      {v.players.length < 2 && <p className="cb-note">بقيت وحدك في الغرفة. غادر وأنشئ غرفة جديدة.</p>}
    </main>
  );
}
