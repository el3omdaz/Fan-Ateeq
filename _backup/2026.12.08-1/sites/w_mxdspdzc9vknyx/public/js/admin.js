/* Admin dashboard: login, orders, products */
(function () {
  'use strict';

  const loginView = document.getElementById('login-view');
  const dashView = document.getElementById('dash-view');
  const loginForm = document.getElementById('login-form');
  const loginMsg = document.getElementById('login-msg');
  const logoutBtn = document.getElementById('logout-btn');
  const ordersList = document.getElementById('orders-list');
  const productsList = document.getElementById('products-list');
  const statsWrap = document.getElementById('admin-stats');

  const STATUS_LABELS = {
    new: 'جديد',
    processing: 'قيد التجهيز',
    done: 'مكتمل',
    cancelled: 'ملغي'
  };
  const CAT_LABELS = { men: 'رجالي', women: 'نسائي', unisex: 'للجنسين', niche: 'نيش' };

  function fmtPrice(p) {
    return Number(p).toLocaleString('ar-KW', { maximumFractionDigits: 2 }) + ' د.ك';
  }

  async function api(path, options) {
    const res = await fetch(path, options);
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function showLogin() {
    loginView.hidden = false;
    dashView.hidden = true;
  }
  function showDash() {
    loginView.hidden = true;
    dashView.hidden = false;
    loadOrders();
    loadProducts();
  }

  /* ---- Login ---- */
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    loginMsg.textContent = '';
    const password = document.getElementById('admin-pass').value;
    const { ok, data } = await api('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    if (ok) {
      showDash();
    } else {
      loginMsg.textContent = data.error || 'فشل الدخول';
      loginMsg.className = 'form-msg error';
    }
  });

  logoutBtn.addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' });
    showLogin();
  });

  /* ---- Tabs ---- */
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('is-active'));
      btn.classList.add('is-active');
      document.getElementById('tab-orders').hidden = btn.dataset.tab !== 'orders';
      document.getElementById('tab-products').hidden = btn.dataset.tab !== 'products';
    });
  });

  /* ---- Orders ---- */
  async function loadOrders() {
    const { ok, status, data } = await api('/api/admin/orders');
    if (status === 401) return showLogin();
    if (!ok) return;

    renderStats(data.orders);
    ordersList.innerHTML = '';

    if (!data.orders.length) {
      const p = document.createElement('p');
      p.className = 'empty-admin';
      p.textContent = 'لا توجد طلبات بعد.';
      ordersList.appendChild(p);
      return;
    }

    data.orders.forEach(order => {
      const card = document.createElement('article');
      card.className = 'order-card';

      const head = document.createElement('div');
      head.className = 'order-head';
      const code = document.createElement('span');
      code.className = 'order-code';
      code.dir = 'ltr';
      code.textContent = order.code;
      const badge = document.createElement('span');
      badge.className = 'status-badge status-' + order.status;
      badge.textContent = STATUS_LABELS[order.status] || order.status;
      const date = document.createElement('span');
      date.className = 'order-date';
      date.textContent = new Date(order.createdAt).toLocaleString('ar');
      head.append(code, badge, date);
      card.appendChild(head);

      const nameP = document.createElement('p');
      nameP.className = 'order-meta';
      const nameLbl = document.createElement('span');
      nameLbl.textContent = 'العميل: ';
      nameP.appendChild(nameLbl);
      nameP.appendChild(document.createTextNode(order.name + ' — '));
      const phoneSpan = document.createElement('span');
      phoneSpan.dir = 'ltr';
      phoneSpan.textContent = order.phone;
      nameP.appendChild(phoneSpan);
      card.appendChild(nameP);

      const addrP = document.createElement('p');
      addrP.className = 'order-meta';
      const addrLbl = document.createElement('span');
      addrLbl.textContent = 'العنوان: ';
      addrP.appendChild(addrLbl);
      addrP.appendChild(document.createTextNode(order.address));
      card.appendChild(addrP);

      const ul = document.createElement('ul');
      ul.className = 'order-items';
      order.items.forEach(it => {
        const li = document.createElement('li');
        li.textContent = it.name + ' × ' + it.qty + ' — ' + fmtPrice(it.price * it.qty);
        ul.appendChild(li);
      });
      card.appendChild(ul);

      const foot = document.createElement('div');
      foot.className = 'order-foot';
      const total = document.createElement('span');
      total.className = 'order-total';
      total.textContent = 'الإجمالي: ' + fmtPrice(order.total);
      foot.appendChild(total);

      const select = document.createElement('select');
      select.className = 'status-select';
      select.setAttribute('aria-label', 'حالة الطلب ' + order.code);
      Object.entries(STATUS_LABELS).forEach(([val, label]) => {
        const opt = document.createElement('option');
        opt.value = val;
        opt.textContent = label;
        if (val === order.status) opt.selected = true;
        select.appendChild(opt);
      });
      select.addEventListener('change', async () => {
        const r = await api('/api/admin/orders/' + order.id, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: select.value })
        });
        if (r.status === 401) return showLogin();
        if (r.ok) {
          badge.className = 'status-badge status-' + select.value;
          badge.textContent = STATUS_LABELS[select.value];
          loadOrders();
        }
      });
      foot.appendChild(select);
      card.appendChild(foot);

      ordersList.appendChild(card);
    });
  }

  function renderStats(orders) {
    const total = orders.length;
    const fresh = orders.filter(o => o.status === 'new').length;
    const revenue = orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + o.total, 0);

    statsWrap.innerHTML = '';
    const stats = [
      { value: String(total), label: 'إجمالي الطلبات' },
      { value: String(fresh), label: 'طلبات جديدة' },
      { value: fmtPrice(revenue), label: 'قيمة الطلبات' }
    ];
    stats.forEach(s => {
      const card = document.createElement('div');
      card.className = 'stat-card';
      const v = document.createElement('span');
      v.className = 'stat-value';
      v.textContent = s.value;
      const l = document.createElement('span');
      l.className = 'stat-label';
      l.textContent = s.label;
      card.append(v, l);
      statsWrap.appendChild(card);
    });
  }

  /* ---- Products ---- */
  async function loadProducts() {
    const { ok, status, data } = await api('/api/admin/products');
    if (status === 401) return showLogin();
    if (!ok) return;

    productsList.innerHTML = '';
    data.products.forEach(p => {
      const card = document.createElement('div');
      card.className = 'admin-product-card';

      const badge = document.createElement('span');
      badge.className = 'cat-badge';
      badge.textContent = CAT_LABELS[p.category] || p.category;
      card.appendChild(badge);

      const nameRow = document.createElement('div');
      nameRow.className = 'row';
      const nameLbl = document.createElement('label');
      nameLbl.textContent = 'الاسم';
      const nameInput = document.createElement('input');
      nameInput.type = 'text';
      nameInput.value = p.name;
      nameInput.maxLength = 80;
      nameRow.append(nameLbl, nameInput);
      card.appendChild(nameRow);

      const notesRow = document.createElement('div');
      notesRow.className = 'row';
      const notesLbl = document.createElement('label');
      notesLbl.textContent = 'النفحات';
      const notesInput = document.createElement('input');
      notesInput.type = 'text';
      notesInput.value = p.notes;
      notesInput.maxLength = 120;
      notesRow.append(notesLbl, notesInput);
      card.appendChild(notesRow);

      const priceRow = document.createElement('div');
      priceRow.className = 'row';
      const priceLbl = document.createElement('label');
      priceLbl.textContent = 'السعر (د.ك)';
      const priceInput = document.createElement('input');
      priceInput.type = 'number';
      priceInput.min = '0.1';
      priceInput.step = '0.5';
      priceInput.value = String(p.price);
      priceRow.append(priceLbl, priceInput);
      card.appendChild(priceRow);

      const availLabel = document.createElement('label');
      availLabel.className = 'availability-toggle';
      const availInput = document.createElement('input');
      availInput.type = 'checkbox';
      availInput.checked = Boolean(p.available);
      availLabel.append(availInput, document.createTextNode(' متوفر في المتجر'));
      card.appendChild(availLabel);

      const saveBtn = document.createElement('button');
      saveBtn.className = 'save-btn';
      saveBtn.type = 'button';
      saveBtn.textContent = 'حفظ';
      saveBtn.addEventListener('click', async () => {
        const r = await api('/api/admin/products/' + p.id, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: nameInput.value.trim(),
            notes: notesInput.value.trim(),
            price: Number(priceInput.value),
            available: availInput.checked
          })
        });
        if (r.status === 401) return showLogin();
        if (r.ok) {
          saveBtn.textContent = '✓ تم الحفظ';
          saveBtn.classList.add('saved');
          setTimeout(() => {
            saveBtn.textContent = 'حفظ';
            saveBtn.classList.remove('saved');
          }, 1500);
        }
      });
      card.appendChild(saveBtn);

      productsList.appendChild(card);
    });
  }

  /* ---- Boot ---- */
  (async function boot() {
    const { data } = await api('/api/admin/session');
    if (data.authenticated) showDash();
    else showLogin();
  })();
})();
