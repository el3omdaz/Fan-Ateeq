'use strict';

const loginScreen = document.getElementById('loginScreen');
const dashboard = document.getElementById('dashboard');
const loginForm = document.getElementById('loginForm');
const loginError = document.getElementById('loginError');
const loginBtn = document.getElementById('loginBtn');
const logoutBtn = document.getElementById('logoutBtn');
const refreshBtn = document.getElementById('refreshBtn');
const bookingsBody = document.getElementById('bookingsBody');
const emptyMsg = document.getElementById('emptyMsg');

let allBookings = [];
let currentFilter = 'all';

const STATUS_LABELS = { new: 'جديدة', confirmed: 'مؤكدة', cancelled: 'ملغاة' };

/* ===== Session check ===== */
async function checkSession() {
  try {
    const res = await fetch('/api/admin/session');
    const data = await res.json();
    if (data.authenticated) {
      showDashboard();
    } else {
      loginScreen.hidden = false;
    }
  } catch {
    loginScreen.hidden = false;
  }
}
checkSession();

/* ===== Login ===== */
loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  loginError.hidden = true;
  loginBtn.disabled = true;
  loginBtn.textContent = 'جارٍ التحقق…';
  try {
    const res = await fetch('/api/admin/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('adminPass').value.trim() })
    });
    const data = await res.json();
    if (res.ok && data.ok) {
      loginForm.reset();
      showDashboard();
    } else {
      loginError.textContent = data.error || 'كلمة المرور غير صحيحة.';
      loginError.hidden = false;
    }
  } catch {
    loginError.textContent = 'تعذّر الاتصال بالخادم.';
    loginError.hidden = false;
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = 'دخول';
  }
});

/* ===== Logout ===== */
logoutBtn.addEventListener('click', async () => {
  try { await fetch('/api/admin/logout', { method: 'POST' }); } catch {}
  dashboard.hidden = true;
  loginScreen.hidden = false;
});

/* ===== Dashboard ===== */
function showDashboard() {
  loginScreen.hidden = true;
  dashboard.hidden = false;
  loadBookings();
}

async function loadBookings() {
  try {
    const res = await fetch('/api/admin/bookings');
    if (res.status === 401) {
      dashboard.hidden = true;
      loginScreen.hidden = false;
      return;
    }
    const data = await res.json();
    if (!data.ok) throw new Error('bad');
    allBookings = data.bookings;
    updateStats();
    renderTable();
  } catch {
    emptyMsg.textContent = 'تعذّر تحميل الحجوزات، حاول التحديث.';
    emptyMsg.hidden = false;
  }
}

refreshBtn.addEventListener('click', loadBookings);

/* ===== Stats ===== */
function updateStats() {
  const today = new Date().toLocaleDateString('en-CA');
  document.getElementById('statTotal').textContent = allBookings.length;
  document.getElementById('statNew').textContent =
    allBookings.filter((b) => b.status === 'new').length;
  document.getElementById('statConfirmed').textContent =
    allBookings.filter((b) => b.status === 'confirmed').length;
  document.getElementById('statToday').textContent =
    allBookings.filter((b) => b.date === today).length;
}

/* ===== Filters ===== */
for (const btn of document.querySelectorAll('.filter-btn')) {
  btn.addEventListener('click', () => {
    document.querySelector('.filter-btn.active').classList.remove('active');
    btn.classList.add('active');
    currentFilter = btn.dataset.filter;
    renderTable();
  });
}

/* ===== Table ===== */
function renderTable() {
  const rows = currentFilter === 'all'
    ? allBookings
    : allBookings.filter((b) => b.status === currentFilter);

  bookingsBody.textContent = '';
  emptyMsg.textContent = 'لا توجد حجوزات مطابقة حتى الآن.';
  emptyMsg.hidden = rows.length > 0;

  for (const b of rows) {
    const tr = document.createElement('tr');

    const tdId = document.createElement('td');
    tdId.className = 'cell-id';
    tdId.textContent = '#' + b.id;
    tr.appendChild(tdId);

    const tdName = document.createElement('td');
    tdName.textContent = b.name;
    const created = document.createElement('span');
    created.className = 'created-at';
    created.textContent = 'سُجّل: ' + formatCreated(b.created_at);
    tdName.appendChild(created);
    tr.appendChild(tdName);

    const tdPhone = document.createElement('td');
    tdPhone.className = 'cell-phone';
    const tel = document.createElement('a');
    tel.href = 'tel:' + encodeURIComponent(b.phone);
    tel.textContent = b.phone;
    tdPhone.appendChild(tel);
    tr.appendChild(tdPhone);

    const tdDate = document.createElement('td');
    tdDate.textContent = formatDate(b.date);
    tr.appendChild(tdDate);

    const tdTime = document.createElement('td');
    tdTime.textContent = formatTime(b.time);
    tr.appendChild(tdTime);

    const tdPeople = document.createElement('td');
    tdPeople.textContent = b.people;
    tr.appendChild(tdPeople);

    const tdNotes = document.createElement('td');
    tdNotes.className = 'cell-notes';
    tdNotes.textContent = b.notes || '—';
    tr.appendChild(tdNotes);

    const tdStatus = document.createElement('td');
    const select = document.createElement('select');
    select.className = 'status-select st-' + b.status;
    select.setAttribute('aria-label', 'حالة الحجز #' + b.id);
    for (const [val, label] of Object.entries(STATUS_LABELS)) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = label;
      if (val === b.status) opt.selected = true;
      select.appendChild(opt);
    }
    select.addEventListener('change', () => updateStatus(b.id, select));
    tdStatus.appendChild(select);
    tr.appendChild(tdStatus);

    bookingsBody.appendChild(tr);
  }
}

async function updateStatus(id, select) {
  const newStatus = select.value;
  select.disabled = true;
  try {
    const res = await fetch('/api/admin/bookings/' + id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: newStatus })
    });
    const data = await res.json();
    if (!res.ok || !data.ok) throw new Error('bad');
    const booking = allBookings.find((b) => b.id === id);
    if (booking) booking.status = newStatus;
    select.className = 'status-select st-' + newStatus;
    updateStats();
    if (currentFilter !== 'all') renderTable();
  } catch {
    alert('تعذّر تحديث حالة الحجز، حاول مرة أخرى.');
    const booking = allBookings.find((b) => b.id === id);
    if (booking) select.value = booking.status;
  } finally {
    select.disabled = false;
  }
}

/* ===== Formatting ===== */
function formatDate(iso) {
  try {
    return new Date(iso + 'T00:00:00').toLocaleDateString('ar-SA', {
      weekday: 'short', day: 'numeric', month: 'short', year: 'numeric'
    });
  } catch { return iso; }
}
function formatTime(t) {
  try {
    const [h, m] = t.split(':').map(Number);
    const d = new Date(); d.setHours(h, m, 0, 0);
    return d.toLocaleTimeString('ar-SA', { hour: 'numeric', minute: '2-digit' });
  } catch { return t; }
}
function formatCreated(sqlDate) {
  try {
    return new Date(sqlDate.replace(' ', 'T') + 'Z').toLocaleString('ar-SA', {
      day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'
    });
  } catch { return sqlDate; }
}
