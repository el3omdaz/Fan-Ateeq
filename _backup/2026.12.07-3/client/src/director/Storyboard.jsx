// الستوري بورد: لوحة لكل مشهد (لقطته الأولى) مع وصفه وحركة الكاميرا والحوار — تُراجَع قبل تصوير أي فيديو
import { ShotBadge, STALE_TEXT, usd } from './shared.jsx';

function BoardCard({ s, i, locked, onOpen, onDraw }) {
  const b = s.boardView || { kind: 'frame', status: 'none', src: '' };
  const st = s.state || { status: 'pending' };
  const drawing = b.status === 'running';
  const chatCount = (s.chat || []).filter((m) => m.role === 'user').length;
  return (
    <div className={`board-card ${st.status}`}>
      <button type="button" className="board-frame" onClick={() => onOpen(s)} title="افتح المشهد وناقش المخرج">
        {b.src ? (
          <img src={b.src} alt="" loading="lazy" />
        ) : s.finalSrc && !drawing ? (
          // مشهد مصوَّر بلا لوحة (إنتاج أقدم من الستوري بورد): نعرض أول لقطة من فيديوه
          <video src={s.finalSrc} muted playsInline preload="metadata" />
        ) : drawing ? (
          <span className="board-empty shimmer"><span className="spinner" /> يرسم اللوحة…</span>
        ) : (
          <span className="board-empty">{b.status === 'failed' ? '⚠️ تعذّر رسم اللوحة' : '🖼️ لم تُرسم بعد'}</span>
        )}
        <span className="board-num">{i + 1}</span>
        <span className="board-dur">{s.duration} ث</span>
        {b.kind === 'ref' && <span className="board-chip">صورتك {s.start.index}</span>}
        {b.kind === 'preview' && <span className="board-chip" title="هذا المشهد يكمل من آخر لقطة للمشهد السابق — اللوحة للمعاينة فقط">معاينة · يكمل من السابق</span>}
        {st.status === 'done' && <span className="board-shot">🎬 مصوَّر</span>}
      </button>
      <div className="board-body">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'nowrap' }}>
          <b className="board-title">{s.title}</b>
          {st.status !== 'pending' && <ShotBadge s={s} />}
        </div>
        {s.summary && <p className="board-summary">{s.summary}</p>}
        {s.camera && <div className="faint">🎥 {s.camera}</div>}
        {s.dialogue?.text && <div className="board-line">🗣️ «{s.dialogue.text}»</div>}
        {b.stale && <div className="board-warn">✏️ الوصف تغيّر بعد رسم اللوحة — أعد رسمها</div>}
        {b.status === 'failed' && b.error && <div className="board-warn err">{b.error}</div>}
        {s.stale && <div className="board-warn">{STALE_TEXT[s.stale]}</div>}
        <div className="row board-actions">
          <button type="button" className="btn sm" onClick={() => onOpen(s)}>💬 ناقش المخرج{chatCount ? ` (${chatCount})` : ''}</button>
          {b.kind !== 'ref' && (
            <button type="button" className="btn sm ghost" disabled={locked || drawing} onClick={() => onDraw(s)}>
              {b.status === 'none' || b.status === 'failed' ? '🖌️ ارسم اللوحة' : '↻ لوحة جديدة'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Storyboard({ p, locked, onOpen, onDraw, onDrawMissing }) {
  const info = p.boardInfo || { pending: 0 };
  return (
    <div className="stack">
      <div className="row board-head">
        <span className="faint grow">كل لوحة هي اللقطة الأولى لمشهدها. راجعها قبل التصوير، واضغط «ناقش المخرج» على أي مشهد لتقول ما تريد تغييره.</span>
        {info.pending > 0 && !locked && (
          <button type="button" className="btn sm" onClick={onDrawMissing}>🖌️ ارسم اللوحات الناقصة ({info.pending}){p.estimate?.boards ? ` ≈ ${usd(p.estimate.boards)}` : ''}</button>
        )}
      </div>
      <div className={`board-grid a${p.aspect.replace(':', 'x')}`}>
        {p.shots.map((s, i) => (
          <BoardCard key={s.id} s={s} i={i} locked={locked} onOpen={onOpen} onDraw={onDraw} />
        ))}
      </div>
    </div>
  );
}
