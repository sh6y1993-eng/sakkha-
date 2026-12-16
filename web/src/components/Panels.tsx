import { describeEvent, kwd, type LogEvent, type PublicMatch } from '../model';

export function EventLog({ events, name }: { events: LogEvent[]; name: (uid: string) => string }) {
  return (
    <ol className="log">
      {[...events].sort((a, b) => b.n - a.n).map((e) => (
        <li key={e.n} className={e.type}>{describeEvent(e, name)}</li>
      ))}
    </ol>
  );
}

export function Accounts({ match, order, name }: { match: PublicMatch; order: string[]; name: (uid: string) => string }) {
  const rows: [string, (uid: string) => string | number][] = [
    ['الخانات المغطاة', (p) => `${match.boards[p].filter(Boolean).length} من 9`],
    ['أرقام مكررة', (p) => match.stats[p].duplicates],
    ['مرات الجوكر', (p) => match.stats[p].jokersUsed],
    ['مرات الحرق', (p) => match.stats[p].burnsUsed],
    ['مرات الحماية', (p) => match.stats[p].shieldsUsed],
    ['إلغاء الجوكر', (p) => match.stats[p].killersUsed],
    ['إجمالي الخسائر', (p) => kwd(match.stats[p].losses)],
  ];
  return (
    <table className="accounts">
      <thead><tr><th />{order.map((p) => <th key={p} scope="col">{name(p)}</th>)}</tr></thead>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}><th scope="row">{label}</th>{order.map((p) => <td key={p}>{value(p)}</td>)}</tr>
        ))}
      </tbody>
    </table>
  );
}
