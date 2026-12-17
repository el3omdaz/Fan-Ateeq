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

createRoot(document.getElementById('root')).render(
  <Boundary>
    <StoreProvider>
      <App />
    </StoreProvider>
  </Boundary>
);
