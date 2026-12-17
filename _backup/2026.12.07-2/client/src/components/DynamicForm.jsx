import { FileInput, Toggle } from './ui.jsx';

export const MULTI = ['images', 'videos', 'audios'];
// نوع الوسائط الذي يقبله الحقل (image | video | audio) أو null
export const mediaOf = (f) => ({ image: 'image', images: 'image', video: 'video', videos: 'video', audio: 'audio', audios: 'audio' })[f.type] || null;

// هل يجب إظهار الحقل حسب شرط showIf
export function visible(field, values) {
  if (!field.showIf) return true;
  return Object.entries(field.showIf).every(([k, v]) => (Array.isArray(v) ? v.includes(values[k]) : values[k] === v));
}

export function defaultsOf(mode) {
  const v = {};
  for (const f of mode?.fields || []) {
    if (f.default !== undefined) v[f.key] = f.default;
    else if (MULTI.includes(f.type)) v[f.key] = [];
    else if (f.type === 'toggle') v[f.key] = false;
    else v[f.key] = '';
  }
  return v;
}

export function missingRequired(mode, values) {
  return (mode?.fields || []).filter((f) => f.required && visible(f, values)).filter((f) => {
    const v = values[f.key];
    return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
  });
}

function Field({ f, value, onChange }) {
  switch (f.type) {
    case 'textarea':
      return <textarea className="textarea" rows={f.rows || 4} value={value ?? ''} placeholder={f.placeholder || ''} onChange={(e) => onChange(e.target.value)} />;
    case 'number':
      return <input className="input" type="number" dir="ltr" min={f.min} max={f.max} step={f.step || 1} value={value ?? ''} placeholder={f.placeholder || ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />;
    case 'slider':
      return (
        <div className="row">
          <input type="range" className="grow" min={f.min} max={f.max} step={f.step || 1} value={value ?? f.min} onChange={(e) => onChange(Number(e.target.value))} style={{ accentColor: 'var(--accent)' }} />
          <span className="badge" style={{ minWidth: 44, justifyContent: 'center' }}>{value}</span>
        </div>
      );
    case 'select':
      if ((f.options || []).length <= 6 && !f.dropdown)
        return (
          <div className="chips">
            {f.options.map((o) => {
              const opt = typeof o === 'object' ? o : { value: o, label: String(o) };
              return (
                <button type="button" key={String(opt.value)} className={`chip ${value === opt.value ? 'active' : ''}`} onClick={() => onChange(opt.value)}>
                  {opt.label}
                </button>
              );
            })}
          </div>
        );
      return (
        <select className="select" value={value ?? ''} onChange={(e) => {
          const opt = f.options.map((o) => (typeof o === 'object' ? o : { value: o })).find((o) => String(o.value) === e.target.value);
          onChange(opt ? opt.value : e.target.value);
        }}>
          {!f.required && <option value="">— تلقائي —</option>}
          {f.options.map((o) => {
            const opt = typeof o === 'object' ? o : { value: o, label: String(o) };
            return <option key={String(opt.value)} value={String(opt.value)}>{opt.label}</option>;
          })}
        </select>
      );
    case 'toggle':
      return <Toggle checked={!!value} onChange={onChange} label={f.toggleLabel} />;
    case 'image':
    case 'video':
    case 'audio':
      return <FileInput accept={f.type} value={value} onChange={onChange} refTag={f.refTag} />;
    case 'images':
    case 'videos':
    case 'audios':
      return <FileInput accept={mediaOf(f)} multiple max={f.max || 10} value={value || []} onChange={onChange} refTag={f.refTag} />;
    case 'text':
    default:
      return <input className="input" dir={f.ltr ? 'ltr' : undefined} value={value ?? ''} placeholder={f.placeholder || ''} onChange={(e) => onChange(e.target.value)} />;
  }
}

export default function DynamicForm({ mode, values, onChange, extra }) {
  const set = (k) => (v) => onChange({ ...values, [k]: v });
  const fields = (mode?.fields || []).filter((f) => visible(f, values));
  const main = fields.filter((f) => !f.advanced);
  const adv = fields.filter((f) => f.advanced);
  return (
    <div className="stack">
      {main.map((f) => (
        <div className="field" key={f.key}>
          <label>
            {f.label}
            {f.required && <span className="req">*</span>}
            {f.key === 'prompt' && extra}
          </label>
          <Field f={f} value={values[f.key]} onChange={set(f.key)} />
          {f.help && <span className="help">{f.help}</span>}
        </div>
      ))}
      {adv.length > 0 && (
        <details>
          <summary className="faint" style={{ cursor: 'pointer', marginBottom: 10 }}>إعدادات متقدمة ({adv.length})</summary>
          <div className="stack">
            {adv.map((f) => (
              <div className="field" key={f.key}>
                <label>{f.label}{f.required && <span className="req">*</span>}</label>
                <Field f={f} value={values[f.key]} onChange={set(f.key)} />
                {f.help && <span className="help">{f.help}</span>}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
