import ClientShare from './pages/ClientShare.jsx';
import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { StoreProvider } from './store.jsx';
import './styles.css';

class Boundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error)
      return (
        <div className="page">
          <div className="card stack" style={{ maxWidth: 600, margin: '60px auto' }}>
            <h3>⚠️ حدث خطأ غير متوقع في الواجهة</h3>
            <pre style={{ whiteSpace: 'pre-wrap', direction: 'ltr' }}>{String(this.state.error?.message || this.state.error)}</pre>
            <button className="btn primary" onClick={() => location.reload()}>إعادة تحميل</button>
          </div>
        </div>
      );
    return this.props.children;
  }
}

function Gate(){const [state,setState]=React.useState(null);const [error,setError]=React.useState('');const [password,setPassword]=React.useState('');const [remember,setRemember]=React.useState(true);React.useEffect(()=>{fetch('/auth/status').then(r=>r.json()).then(setState).catch(()=>setError('تعذر الاتصال بالخادم'));},[]);if(state?.authenticated)return <StoreProvider><App />{state.required&&<button className="btn" style={{position:'fixed',bottom:8,left:8,zIndex:100}} onClick={()=>fetch('/auth/logout',{method:'POST'}).then(()=>location.reload())}>تسجيل الخروج</button>}</StoreProvider>;return <div className="page"><form className="card stack" style={{maxWidth:420,margin:'80px auto'}} onSubmit={async e=>{e.preventDefault();try{const r=await fetch('/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password,remember})});if(!r.ok)throw Error((await r.json()).error);location.reload();}catch(e){setError(e.message);}}}><h2>الفن العتيق</h2><input className="input" type="password" placeholder="كلمة مرور التطبيق" value={password} onChange={e=>setPassword(e.target.value)} required/><label><input type="checkbox" checked={remember} onChange={e=>setRemember(e.target.checked)}/> تذكر الدخول</label><button className="btn primary" disabled={!state}>دخول</button>{error&&<p>{error}</p>}</form></div>}
createRoot(document.getElementById('root')).render(
  <Boundary>
    {location.pathname.startsWith("/share/")?<ClientShare/>:<Gate/>}
  </Boundary>
);
