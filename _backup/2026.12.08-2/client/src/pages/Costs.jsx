import { useEffect, useState } from 'react';
import { api, timeAgo } from '../api.js';
import { useStore } from '../store.jsx';

const usd = (n) => (n == null || Number.isNaN(n) ? '—' : `$${Number(n).toFixed(Number(n) < 1 ? 3 : 2)}`);

function Breakdown({ title, rows, total }) {
  if (!rows?.length) return null;
  return (
    <div className="card stack" style={{ gap: 10 }}>
      <h3 style={{ margin: 0 }}>{title}</h3>
      {rows.map((r) => (
        <div key={r.key} className="cost-row">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="grow" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name || r.key || '—'}</span>
            <span className="faint">{r.count}×</span>
            <b>{usd(r.usd)}</b>
          </div>
          <div className="meter"><i style={{ width: `${total ? Math.max(2, (r.usd / total) * 100) : 0}%` }} /></div>
        </div>
      ))}
    </div>
  );
}

export default function Costs() {
  const { settings, loadSettings, toast } = useStore();
  const [days, setDays] = useState(30);
  const [data, setData] = useState(null);
  const [bal, setBal] = useState(null);
  const [budget, setBudget] = useState('');

  useEffect(() => {
    api.get(`/api/costs?days=${days}`).then(setData).catch((e) => toast(e.message, 'err'));
  }, [days]);
  useEffect(() => {
    api.get('/api/costs/balances').then(setBal).catch(() => setBal({}));
  }, []);
  useEffect(() => {
    if (settings) setBudget(settings.monthlyBudget || '');
  }, [settings?.monthlyBudget]);

  const saveBudget = async () => {
    await api.put('/api/settings', { monthlyBudget: Number(budget) || 0 });
    await loadSettings();
    const d = await api.get(`/api/costs?days=${days}`);
    setData(d);
    toast('تم حفظ الميزانية', 'ok');
  };

  if (!data) return <div className="page"><span className="spinner" /></div>;
  const maxDay = Math.max(...data.byDay.map((d) => d.usd), 0.0001);
  const pct = data.budget ? Math.min(100, (data.month / data.budget) * 100) : 0;
  const balance = (b, label) => (
    <div className="card kpi">
      <span className="faint">{label}</span>
      <b>{b == null ? '—' : b.error ? <span className="badge err">{b.error}</span> : usd(b.usd)}</b>
      {b?.used != null && <span className="faint">المستهلك: {usd(b.used)}</span>}
    </div>
  );

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>التكاليف</h1>
          <p>تكلفة كل مهمة (الفعلية من PiAPI، والمحسوبة من أسعار kie.ai حسب إعداداتها)، وتكلفة المحادثة وكتابة البرومبتات من OpenRouter.</p>
        </div>
        <div className="chips">
          {[7, 30, 90].map((d) => (
            <button key={d} className={`chip ${days === d ? 'active' : ''}`} onClick={() => setDays(d)}>آخر {d} يوم</button>
          ))}
        </div>
      </div>

      <div className="kpis">
        <div className="card kpi"><span className="faint">اليوم</span><b>{usd(data.today)}</b></div>
        <div className="card kpi"><span className="faint">هذا الشهر</span><b>{usd(data.month)}</b>{data.budget > 0 && <span className="faint">من ميزانية {usd(data.budget)}</span>}</div>
        <div className="card kpi"><span className="faint">آخر {data.days} يوم</span><b>{usd(data.total)}</b><span className="faint">kie.ai {usd(data.byProvider.kie || 0)} · PiAPI {usd(data.byProvider.piapi)} · OpenRouter {usd(data.byProvider.openrouter)}</span></div>
        {bal?.kie && balance(bal.kie, 'رصيد kie.ai')}
        {balance(bal?.piapi, 'رصيد PiAPI')}
        {balance(bal?.openrouter, 'رصيد OpenRouter')}
      </div>

      {data.budget > 0 && (
        <div className={`card budget ${pct >= 100 ? 'over' : pct >= 80 ? 'warn' : ''}`}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <b>{pct >= 100 ? '⚠️ تجاوزت ميزانية الشهر' : pct >= 80 ? '⚠️ اقتربت من ميزانية الشهر' : 'ميزانية الشهر'}</b>
            <span>{usd(data.month)} / {usd(data.budget)} ({pct.toFixed(0)}%)</span>
          </div>
          <div className="meter big"><i style={{ width: `${pct}%` }} /></div>
        </div>
      )}

      <div className="card" style={{ marginBottom: 14 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>الصرف اليومي</h3>
          <span className="faint">مرّر على العمود لرؤية القيمة</span>
        </div>
        <div className="day-bars">
          {data.byDay.map((d) => (
            <div key={d.date} className="day-bar" title={`${d.date}: ${usd(d.usd)}`}>
              <i style={{ height: `${d.usd ? Math.max(3, (d.usd / maxDay) * 100) : 0}%` }} />
            </div>
          ))}
        </div>
        <div className="row faint" style={{ justifyContent: 'space-between', marginTop: 6, fontSize: 12, direction: 'ltr' }}>
          <span>{data.byDay[0]?.date}</span>
          <span>{data.byDay[data.byDay.length - 1]?.date}</span>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 14 }}>
        <Breakdown title="حسب النموذج" rows={data.byModel} total={data.total} />
        <Breakdown title="حسب المشروع" rows={data.byProject} total={data.total} />
        <Breakdown title="حسب النوع" rows={data.byKind} total={data.total} />
        <Breakdown title="حسب العلامة التجارية" rows={data.byBrand} total={data.total} />
      </div>

      {data.recent.length > 0 && (
        <div className="card" style={{ marginBottom: 14 }}>
          <h3>آخر العمليات</h3>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>العملية</th><th>النموذج</th><th>المزوّد</th><th>الوقت</th><th>التكلفة</th></tr></thead>
              <tbody>
                {data.recent.map((e, i) => (
                  <tr key={i}>
                    <td>
                      {e.title || '—'}
                      {/* طلب أُوقف أثناء الكتابة: المزوّد يحاسب عليه ولا يُرجع استهلاكه، فيُسجَّل تقديراً */}
                      {e.estimated && <span className="faint" title="المزوّد يحاسب على ما قرأه النموذج وكتبه قبل الإيقاف ولا يُرجع الرقم الدقيق"> · أُوقف (تقدير)</span>}
                    </td>
                    <td className="faint">{e.model}</td>
                    <td><span className="badge">{{ piapi: 'PiAPI', kie: 'kie.ai' }[e.provider] || 'OpenRouter'}</span></td>
                    <td className="faint">{timeAgo(e.at)}</td>
                    <td><b>{e.estimated ? '≈ ' : ''}{usd(e.usd)}</b></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {!data.total && <div className="empty card"><div className="big">💰</div>لا توجد تكاليف مسجلة في هذه الفترة بعد — ستظهر هنا تلقائياً بعد أول توليد.</div>}

      <div className="card row" style={{ marginTop: 14 }}>
        <span className="grow">🎯 ميزانية شهرية (اختياري) — تنبيه عند الاقتراب منها</span>
        <input className="input" type="number" min={0} step={1} dir="ltr" style={{ width: 120 }} value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="$" />
        <button className="btn" onClick={saveBudget}>حفظ</button>
      </div>
    </div>
  );
}
