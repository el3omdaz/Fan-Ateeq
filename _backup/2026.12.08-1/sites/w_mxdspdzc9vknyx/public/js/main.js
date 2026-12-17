/* Shared: mobile nav + cart counter + footer year */
(function () {
  'use strict';

  const CART_KEY = 'khinnah_cart_v1';

  function getCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      const data = raw ? JSON.parse(raw) : [];
      return Array.isArray(data) ? data : [];
    } catch { return []; }
  }

  function saveCart(items) {
    localStorage.setItem(CART_KEY, JSON.stringify(items));
    updateCount();
  }

  function addToCart(product) {
    const items = getCart();
    const found = items.find(i => i.id === product.id);
    if (found) {
      found.qty = Math.min(found.qty + 1, 20);
    } else {
      items.push({ id: product.id, name: product.name, price: product.price, image: product.image, qty: 1 });
    }
    saveCart(items);
  }

  function updateCount() {
    const total = getCart().reduce((s, i) => s + i.qty, 0);
    document.querySelectorAll('[data-cart-count]').forEach(el => { el.textContent = String(total); });
  }

  window.KhinnahCart = { getCart, saveCart, addToCart, updateCount };

  document.addEventListener('DOMContentLoaded', () => {
    updateCount();

    const yearEls = document.querySelectorAll('[data-year]');
    yearEls.forEach(el => { el.textContent = String(new Date().getFullYear()); });

    const toggle = document.querySelector('.nav-toggle');
    const nav = document.getElementById('site-nav');
    if (toggle && nav) {
      toggle.addEventListener('click', () => {
        const open = nav.classList.toggle('open');
        toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    }
  });
})();
