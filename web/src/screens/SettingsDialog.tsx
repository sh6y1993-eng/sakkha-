import { Dialog } from '../components/Dialog';
import { useDoc } from '../hooks';
import { play } from '../sound';
import { updateSettings, useSettings } from '../settings';
import { kwd } from '../model';

export function SettingsDialog({ uid, onClose }: { uid: string; onClose: () => void }) {
  const s = useSettings();
  const stats = useDoc<Record<string, number>>(`playerStats/${uid}`).data;
  return (
    <Dialog title="الإعدادات" onClose={onClose}>
      <label className="field">
        <span>اسمك</span>
        <input value={s.name} maxLength={20} onChange={(e) => updateSettings({ name: e.target.value })} />
      </label>
      <label className="check">
        <input type="checkbox" checked={s.sound} onChange={(e) => { updateSettings({ sound: e.target.checked }); play('turn'); }} />
        <span>تشغيل الأصوات</span>
      </label>
      <label className="field">
        <span>مستوى الصوت</span>
        <input type="range" min="0" max="1" step="0.1" value={s.volume} disabled={!s.sound}
          onChange={(e) => { updateSettings({ volume: Number(e.target.value) }); play('turn'); }} />
      </label>
      <label className="check">
        <input type="checkbox" checked={s.calm} onChange={(e) => updateSettings({ calm: e.target.checked })} />
        <span>تقليل الحركة</span>
      </label>
      <h3>سجلك</h3>
      {stats ? (
        <p>
          {stats.games} مباراة: فوز {stats.wins}، خسارة {stats.defeats}، تعادل {stats.draws}.
          إجمالي خسائر المكرر {kwd(stats.losses)}.
        </p>
      ) : <p>لم تكمل أي مباراة بعد.</p>}
    </Dialog>
  );
}
