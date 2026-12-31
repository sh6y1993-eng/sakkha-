import { useEffect } from 'react';
import { End } from './screens/End';
import { Home } from './screens/Home';
import { Match } from './screens/Match';
import { Waiting } from './screens/Waiting';
import { useCatBomb } from './useCatBomb';

export function CatBombApp({ onExit }: { onExit?: () => void } = {}) {
  const app = useCatBomb();
  useEffect(() => { document.body.classList.add('cb-active'); return () => document.body.classList.remove('cb-active'); }, []);
  const v = app.view;
  let screen: React.ReactNode;
  if (!app.ready) screen = <main className="cb-center-msg"><p role="status">جاري الاتصال…</p></main>;
  else if (!app.uid) screen = <main className="cb-center-msg"><h1>تعذّر الدخول</h1><p>{app.error || 'حاول مرة أخرى بعد قليل.'}</p><button className="cb-btn" onClick={() => location.reload()}>إعادة المحاولة</button></main>;
  else if (!app.code) screen = <Home app={app} onExit={onExit} />;
  else if (!v) screen = <main className="cb-center-msg"><p role="status">جاري تحميل الغرفة…</p><button className="cb-btn quiet" onClick={() => void app.leave()}>الرئيسية</button></main>;
  else if (v.status === 'waiting') screen = <Waiting app={app} />;
  else if (v.match?.phase === 'ended' && v.match.result) screen = <End app={app} />;
  else if (v.match) screen = <Match app={app} />;
  else screen = <main className="cb-center-msg"><p role="status">جاري تحميل الطاولة…</p></main>;
  const atHome = app.ready && !!app.uid && !app.code;
  return (
    <div className={`cb-root${atHome ? ' cb-on-home' : ''}${app.wallet?.equipped.back ? ` ${app.wallet.equipped.back.replace('back_', 'bk-')}` : ''}`}>
      {app.offline && <p className="cb-banner" role="alert" data-testid="cb-offline">انقطع الاتصال بالخادم. نحاول إرجاعك للطاولة…</p>}
      {screen}
      {app.error && app.uid && <p className="cb-toast" role="alert" data-testid="cb-error" onClick={app.dismissError}>{app.error}</p>}
    </div>
  );
}
