/* Category page: load products from API and render cards */
(function () {
  'use strict';

  const category = document.body.dataset.category;
  const grid = document.getElementById('products-grid');
  if (!category || !grid) return;

  function fmtPrice(p) {
    return p.toLocaleString('ar-KW', { maximumFractionDigits: 2 }) + ' د.ك';
  }

  function renderProduct(p) {
    const card = document.createElement('article');
    card.className = 'product-card';

    const img = document.createElement('img');
    img.src = p.image;
    img.alt = 'عطر ' + p.name;
    img.loading = 'lazy';
    card.appendChild(img);

    const body = document.createElement('div');
    body.className = 'product-card-body';

    const name = document.createElement('h3');
    name.className = 'product-name';
    name.textContent = p.name;
    body.appendChild(name);

    const notes = document.createElement('p');
    notes.className = 'product-notes';
    notes.textContent = p.notes;
    body.appendChild(notes);

    const price = document.createElement('p');
    price.className = 'product-price';
    price.textContent = fmtPrice(p.price);
    body.appendChild(price);

    if (p.available) {
      const btn = document.createElement('button');
      btn.className = 'btn btn-outline';
      btn.type = 'button';
      btn.textContent = 'أضف للسلة';
      btn.addEventListener('click', () => {
        window.KhinnahCart.addToCart(p);
        btn.textContent = '✓ أُضيف';
        btn.classList.add('added');
        setTimeout(() => {
          btn.textContent = 'أضف للسلة';
          btn.classList.remove('added');
        }, 1400);
      });
      body.appendChild(btn);
    } else {
      const sold = document.createElement('p');
      sold.className = 'product-soldout';
      sold.textContent = 'غير متوفر حاليًا';
      body.appendChild(sold);
    }

    card.appendChild(body);
    return card;
  }

  async function load() {
    try {
      const res = await fetch('/api/products?category=' + encodeURIComponent(category));
      if (!res.ok) throw new Error('bad status');
      const data = await res.json();
      grid.innerHTML = '';
      if (!data.products.length) {
        const p = document.createElement('p');
        p.className = 'empty-hint';
        p.textContent = 'لا توجد عطور في هذا القسم حاليًا.';
        grid.appendChild(p);
        return;
      }
      data.products.forEach(prod => grid.appendChild(renderProduct(prod)));
    } catch {
      grid.innerHTML = '';
      const p = document.createElement('p');
      p.className = 'empty-hint';
      p.textContent = 'تعذّر تحميل العطور، حدّث الصفحة من فضلك.';
      grid.appendChild(p);
    }
  }

  load();
})();
