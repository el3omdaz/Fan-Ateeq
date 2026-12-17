/* Cart page: render items, quantities, checkout form */
(function () {
  'use strict';

  const itemsWrap = document.getElementById('cart-items');
  const emptyMsg = document.getElementById('cart-empty');
  const totalEl = document.getElementById('cart-total');
  const checkoutPanel = document.getElementById('checkout-panel');
  const form = document.getElementById('checkout-form');
  const msg = document.getElementById('form-msg');
  const btn = document.getElementById('checkout-btn');
  const cartWrap = document.getElementById('cart-wrap');
  const successBox = document.getElementById('order-success');
  const codeEl = document.getElementById('order-code');

  function fmtPrice(p) {
    return p.toLocaleString('ar-KW', { maximumFractionDigits: 2 }) + ' د.ك';
  }

  function render() {
    const items = window.KhinnahCart.getCart();
    itemsWrap.innerHTML = '';

    if (!items.length) {
      emptyMsg.hidden = false;
      checkoutPanel.style.display = 'none';
      totalEl.textContent = '—';
      return;
    }
    emptyMsg.hidden = true;
    checkoutPanel.style.display = '';

    let total = 0;
    items.forEach(item => {
      total += item.price * item.qty;

      const row = document.createElement('div');
      row.className = 'cart-item';

      const img = document.createElement('img');
      img.src = item.image;
      img.alt = 'عطر ' + item.name;
      row.appendChild(img);

      const info = document.createElement('div');
      const name = document.createElement('p');
      name.className = 'cart-item-name';
      name.textContent = item.name;
      info.appendChild(name);
      const price = document.createElement('p');
      price.className = 'cart-item-price';
      price.textContent = fmtPrice(item.price) + ' × ' + item.qty + ' = ' + fmtPrice(item.price * item.qty);
      info.appendChild(price);
      row.appendChild(info);

      const controls = document.createElement('div');
      controls.className = 'cart-item-controls';

      const minus = document.createElement('button');
      minus.className = 'qty-btn';
      minus.type = 'button';
      minus.textContent = '−';
      minus.setAttribute('aria-label', 'إنقاص الكمية');
      minus.addEventListener('click', () => changeQty(item.id, -1));

      const qty = document.createElement('span');
      qty.className = 'qty-value';
      qty.textContent = String(item.qty);

      const plus = document.createElement('button');
      plus.className = 'qty-btn';
      plus.type = 'button';
      plus.textContent = '+';
      plus.setAttribute('aria-label', 'زيادة الكمية');
      plus.addEventListener('click', () => changeQty(item.id, 1));

      const remove = document.createElement('button');
      remove.className = 'remove-btn';
      remove.type = 'button';
      remove.textContent = 'حذف';
      remove.addEventListener('click', () => removeItem(item.id));

      controls.append(minus, qty, plus, remove);
      row.appendChild(controls);
      itemsWrap.appendChild(row);
    });

    totalEl.textContent = fmtPrice(total);
  }

  function changeQty(id, delta) {
    const items = window.KhinnahCart.getCart();
    const item = items.find(i => i.id === id);
    if (!item) return;
    item.qty = Math.max(1, Math.min(20, item.qty + delta));
    window.KhinnahCart.saveCart(items);
    render();
  }

  function removeItem(id) {
    const items = window.KhinnahCart.getCart().filter(i => i.id !== id);
    window.KhinnahCart.saveCart(items);
    render();
  }

  function setMsg(text, type) {
    msg.textContent = text;
    msg.className = 'form-msg' + (type ? ' ' + type : '');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setMsg('', '');

    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    const items = window.KhinnahCart.getCart();
    if (!items.length) {
      setMsg('سلتك فارغة.', 'error');
      return;
    }

    btn.disabled = true;
    btn.textContent = 'جاري إرسال الطلب…';

    try {
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: document.getElementById('f-name').value.trim(),
          phone: document.getElementById('f-phone').value.trim(),
          address: document.getElementById('f-address').value.trim(),
          items: items.map(i => ({ id: i.id, qty: i.qty }))
        })
      });
      const data = await res.json();
      if (!res.ok) {
        setMsg(data.error || 'تعذّر إرسال الطلب.', 'error');
        return;
      }
      window.KhinnahCart.saveCart([]);
      codeEl.textContent = data.code;
      cartWrap.hidden = true;
      successBox.hidden = false;
      window.scrollTo({ top: 0 });
    } catch {
      setMsg('تعذّر الاتصال بالخادم، حاول مرة أخرى.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'تأكيد الطلب — الدفع عند الاستلام';
    }
  });

  render();
})();
