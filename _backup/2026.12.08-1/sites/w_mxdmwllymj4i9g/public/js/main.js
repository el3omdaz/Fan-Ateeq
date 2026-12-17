'use strict';

/* ===== Mobile nav ===== */
const navToggle = document.getElementById('navToggle');
const mainNav = document.getElementById('mainNav');
navToggle.addEventListener('click', () => {
  const open = mainNav.classList.toggle('open');
  navToggle.setAttribute('aria-expanded', String(open));
  navToggle.setAttribute('aria-label', open ? 'إغلاق القائمة' : 'فتح القائمة');
});
mainNav.addEventListener('click', (e) => {
  if (e.target.tagName === 'A') {
    mainNav.classList.remove('open');
    navToggle.setAttribute('aria-expanded', 'false');
  }
});

/* ===== Footer year ===== */
document.getElementById('year').textContent = new Date().getFullYear();

/* ===== Menu icons (inline SVG) ===== */
const ICONS = {
  espresso: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h10v5a4 4 0 0 1-4 4h-2a4 4 0 0 1-4-4z"/><path d="M16 9h1.5a2 2 0 0 1 0 4H16"/><path d="M4 20h16"/></svg>',
  cup: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9h12v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8.5 3q-1.3 1.7 0 3.5M12 3q-1.3 1.7 0 3.5"/></svg>',
  dallah: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 8.5c.8 1.6.6 3-.5 4.5-1.4 2-1.4 4.5.5 6.5h5c1.9-2 1.9-4.5.5-6.5-1.1-1.5-1.3-2.9-.5-4.5z"/><path d="M9 8.5h6l1-2H8z"/><path d="M12 6.3l-1-2.2q1-.8 2 0l-1 2.2z"/><circle cx="12" cy="2.6" r=".8"/><path d="M9.3 9.5q-3.3 1-3 4.5"/><path d="M14.8 10q2.7 1.8 1.7 5"/></svg>',
  v60: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h14l-5 7h-4z"/><path d="M12 11v3"/><path d="M8 17h8v1.5a2.5 2.5 0 0 1-2.5 2.5h-3A2.5 2.5 0 0 1 8 18.5z"/></svg>',
  iced: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h10l-1.2 13a1.5 1.5 0 0 1-1.5 1.3H9.7A1.5 1.5 0 0 1 8.2 20z"/><path d="M15.5 7L18 2.5"/><rect x="9.5" y="10" width="2.6" height="2.6" rx=".5"/><rect x="12.6" y="14" width="2.6" height="2.6" rx=".5"/></svg>'
};

/* ===== Load menu ===== */
async function loadMenu() {
  const grid = document.getElementById('menuGrid');
  try {
    const res = await fetch('/api/menu');
    const data = await res.json();
    if (!data.ok) throw new Error('bad');
    grid.textContent = '';
    for (const item of data.items) {
      const card = document.createElement('article');
      card.className = 'menu-card';

      if (item.tag) {
        const tag = document.createElement('span');
        tag.className = 'm-tag';
        tag.textContent = item.tag;
        card.appendChild(tag);
      }

      const icon = document.createElement('span');
      icon.className = 'm-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.innerHTML = ICONS[item.icon] || ICONS.cup; // ثابتة من الكود، ليست من المستخدم
      card.appendChild(icon);

      const h3 = document.createElement('h3');
      h3.textContent = item.name;
      card.appendChild(h3);

      const en = document.createElement('span');
      en.className = 'm-en';
      en.textContent = item.name_en;
      card.appendChild(en);

      const desc = document.createElement('p');
      desc.className = 'm-desc';
      desc.textContent = item.description;
      card.appendChild(desc);

      const price = document.createElement('div');
      price.className = 'm-price';
      const num = document.createElement('span');
      num.textContent = Number(item.price).toLocaleString('ar-SA');
      const cur = document.createElement('span');
      cur.className = 'cur';
      cur.textContent = 'ريال';
      price.append(num, cur);
      card.appendChild(price);

      grid.appendChild(card);
    }
  } catch {
    grid.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'menu-loading';
    p.textContent = 'تعذّر تحميل المنيو حاليًا، حاول تحديث الصفحة.';
    grid.appendChild(p);
  }
}
loadMenu();

/* ===== Booking form ===== */
const form = document.getElementById('bookingForm');
const alertBox = document.getElementById('formAlert');
const successBox = document.getElementById('bookingSuccess');
const successMsg = document.getElementById('successMsg');
const submitBtn = document.getElementById('bookingSubmit');
const dateInput = document.getElementById('bDate');

/* منع اختيار تاريخ سابق */
dateInput.min = new Date().toLocaleDateString('en-CA');

function showErrors(errors) {
  alertBox.hidden = false;
  alertBox.textContent = '';
  const ul = document.createElement('ul');
  for (const err of errors) {
    const li = document.createElement('li');
    li.textContent = err;
    ul.appendChild(li);
  }
  alertBox.appendChild(ul);
  alertBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  alertBox.hidden = true;

  const payload = {
    name: form.name.value.trim(),
    phone: form.phone.value.trim(),
    date: form.date.value,
    time: form.time.value,
    people: Number(form.people.value),
    notes: form.notes.value.trim()
  };

  const errors = [];
  if (payload.name.length < 2) errors.push('فضلًا أدخل اسمك الكامل.');
  if (!/^(05\d{8}|\+9665\d{8})$/.test(payload.phone.replace(/[\s-]/g, ''))) {
    errors.push('رقم الجوال يجب أن يكون بصيغة 05xxxxxxxx.');
  }
  if (!payload.date) errors.push('اختر تاريخ الحجز.');
  if (!payload.time) errors.push('اختر وقت الحجز.');
  if (!payload.people) errors.push('اختر عدد الأشخاص.');
  if (errors.length) { showErrors(errors); return; }

  submitBtn.disabled = true;
  submitBtn.textContent = 'جارٍ إرسال الحجز…';

  try {
    const res = await fetch('/api/bookings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      showErrors(data.errors || ['حدث خطأ غير متوقع، حاول مرة أخرى.']);
      return;
    }
    form.hidden = true;
    successBox.hidden = false;
    successMsg.textContent = '';
    const txt1 = document.createTextNode('رقم حجزك هو ');
    const strong = document.createElement('strong');
    strong.textContent = '#' + data.id;
    const txt2 = document.createTextNode('. سنتواصل معك قريبًا لتأكيد الموعد.');
    successMsg.append(txt1, strong, txt2);
    successBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch {
    showErrors(['تعذّر الاتصال بالخادم، تأكد من اتصالك بالإنترنت.']);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'تأكيد الحجز';
  }
});

document.getElementById('newBookingBtn').addEventListener('click', () => {
  form.reset();
  form.hidden = false;
  successBox.hidden = true;
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
