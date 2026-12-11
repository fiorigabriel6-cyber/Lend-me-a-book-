import './styles.css';
import { BrowserMultiFormatReader } from '@zxing/browser';

const API_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const tokenKey = 'lend-me-a-book-token';
const invitationKey = 'lend-me-a-book-invitation';
const state = {
  user: null,
  books: [],
  contacts: [],
  loans: [],
  notifications: [],
  messages: [],
  history: [],
  filter: 'all',
  map: null,
  mapLayers: [],
  scanner: null,
  scannerStream: null,
  syncTimer: null,
  syncInFlight: false,
  activeConversationId: null
};

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];

async function api(path, options = {}) {
  const token = localStorage.getItem(tokenKey);
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    }

  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path === '/api/auth/profile') logout();
    throw new Error(body.error?.message || 'No se pudo completar la solicitud');
  }

  return body;
}

function refreshActiveConversation() {
  if (!state.activeConversationId) return;
  const messages = state.messages
    .filter(message =>
      message.sender_id === state.activeConversationId ||
      message.receiver_id === state.activeConversationId
    )
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const list = $('#conversation-list');
  if (!list) return;
  list.innerHTML = messages.map(message => `
    <div class="message-bubble ${message.sender_id === state.user.id ? 'mine' : 'theirs'}">
      ${escapeHtml(message.body)}
      <small>${new Date(message.created_at).toLocaleString('es-AR')}</small>
    </div>
  `).join('');
  list.scrollTop = list.scrollHeight;
}

async function inviteFriend() {
  try {
    const result = await api('/api/invitations', { method: 'POST' });
    const url = `${window.location.origin}/?invite=${encodeURIComponent(result.invitation.token)}`;
    await navigator.clipboard.writeText(url);
    showToast('Enlace de invitación copiado');
  } catch (error) {
    showToast(error.message);
  }
}

function renderMessages() {
  const conversations = new Map();
  state.messages.forEach(message => {
    const otherId = message.sender_id === state.user.id ? message.receiver_id : message.sender_id;
    const otherName = message.sender_id === state.user.id ? message.receiver_name : message.sender_name;
    const current = conversations.get(otherId);
    if (!current || new Date(message.created_at) > new Date(current.created_at)) {
      conversations.set(otherId, { otherId, otherName, ...message });
    }
  });

  $('#messages-list').innerHTML = conversations.size ? [...conversations.values()].map(message => {
    const unread = message.receiver_id === state.user.id && !message.read_at;
    return `
      <article class="card message-card ${unread ? 'unread' : ''}" data-conversation="${message.otherId}" tabindex="0" role="button">
        <span class="badge">${unread ? 'Mensaje nuevo' : 'Conversación'}</span>
        <h3>${escapeHtml(message.otherName)}</h3>
        <p class="message-preview">${escapeHtml(message.body)}</p>
        <p>${new Date(message.created_at).toLocaleString('es-AR')}</p>
        <div class="card-actions">
          <button data-conversation="${message.otherId}">Abrir chat</button>
          <button class="delete-chat-button" data-delete-conversation="${message.otherId}">Eliminar chat</button>
        </div>
      </article>
    `;
  }).join('') : '<div class="empty">Todavía no hay mensajes.</div>';
}

async function openConversation(otherId) {
  state.activeConversationId = otherId;
  const messages = state.messages
    .filter(message => message.sender_id === otherId || message.receiver_id === otherId)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  const otherName = messages[0]?.sender_id === state.user.id
    ? messages[0].receiver_name
    : messages[0]?.sender_name;
  const contact = state.contacts.find(item => item.linked_user_id === otherId);
  openModal(`Mensajes con ${otherName || 'contacto'}`, `
    <div id="conversation-list" class="stack-list">
      ${messages.map(message => `
        <div class="message-bubble ${message.sender_id === state.user.id ? 'mine' : 'theirs'}">
          ${escapeHtml(message.body)}
          <small>${new Date(message.created_at).toLocaleString('es-AR')}</small>
        </div>
      `).join('')}
    </div>
    ${contact ? `
      <form id="message-form" class="message-compose">
        <input name="body" maxlength="1000" placeholder="Escribí un mensaje..." required />
        <button class="primary" type="submit">Enviar</button>
      </form>
    ` : '<p class="rating-summary">El contacto debe estar vinculado para responder.</p>'}
    <div class="conversation-actions">
      <button class="delete-chat-button" data-delete-conversation="${otherId}">Eliminar chat</button>
    </div>
  `);

  await Promise.all(messages
    .filter(message => message.receiver_id === state.user.id && !message.read_at)
    .map(message => api(`/api/messages/${message.id}/read`, { method: 'PATCH' })));
  await loadAll();
  refreshActiveConversation();

  if (contact) {
    $('#message-form').addEventListener('submit', async event => {
      event.preventDefault();
      const body = new FormData(event.currentTarget).get('body').trim();
      try {
        await api('/api/messages', {
          method: 'POST',
          body: JSON.stringify({ contactId: contact.id, body })
        });
        closeModal();
        showToast('Mensaje enviado');
        await loadAll();
      } catch (error) {
        showToast(error.message);
      }

    });
  }
}

function openNewMessage() {
  const linkedContacts = state.contacts.filter(contact => contact.linked_user_id);
  if (!linkedContacts.length) {
    showToast('Necesitás contactos vinculados para enviar mensajes');
    return;
  }
  openModal('Nuevo mensaje', `
    <form id="new-message-form" class="form-grid">
      <label>Contacto<select name="contactId">${linkedContacts.map(contact => `<option value="${contact.id}">${escapeHtml(contact.name)}</option>`).join('')}</select></label>
      <label>Mensaje<textarea name="body" maxlength="1000" rows="4" required placeholder="Escribí tu mensaje..."></textarea></label>
      <button class="primary" type="submit">Enviar mensaje</button>
    </form>
  `);
  $('#new-message-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          contactId: form.get('contactId'),
          body: form.get('body').trim()
        })
      });
      closeModal();
      showToast('Mensaje enviado');
      await loadAll();
    } catch (error) {
      showToast(error.message);
    }
  });
}

async function deleteConversation(otherUserId) {
  if (!window.confirm('¿Eliminar este chat? El otro usuario conservará sus mensajes.')) return;
  try {
    await api(`/api/messages/conversation/${otherUserId}`, { method: 'DELETE' });
    closeModal();
    showToast('Chat eliminado');
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function rateBook(id, rating) {
  try {
    await api(`/api/books/${id}/rating`, {
      method: 'PUT',
      body: JSON.stringify({ rating })
    });
    showToast('Calificación guardada');
    await loadAll();
    openBookDetails(id);
  } catch (error) {
    showToast(error.message);
  }
}

function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.remove('hidden');
  window.clearTimeout(showToast.timeout);
  showToast.timeout = window.setTimeout(() => toast.classList.add('hidden'), 3500);
}

function openModal(title, html) {
  $('#modal-title').textContent = title;
  $('#modal-body').innerHTML = html;
  $('#modal').classList.remove('hidden');
}

function closeModal() {
  stopScanner();
  state.activeConversationId = null;
  $('#modal').classList.add('hidden');
  $('#modal-body').innerHTML = '';
}

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  })[character]);
}

function formatDate(value) {
  if (!value) return 'Sin fecha';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return 'Fecha inválida';
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'UTC'
  }).format(date);
}

function toLocalDateInput(daysFromToday) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function setAuthMode(mode) {
  const register = mode === 'register';
  $$('.auth-tabs button').forEach(button => button.classList.toggle('active', button.dataset.authTab === mode));
  $('#name-field').classList.toggle('hidden', !register);
  $('#phone-field').classList.toggle('hidden', !register);
  $('#name-field input').required = register;
  $('#auth-form button[type="submit"]').textContent = register ? 'Crear cuenta' : 'Ingresar';
  $('#auth-error').textContent = '';
}

async function handleAuth(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const mode = $('.auth-tabs button.active').dataset.authTab;
  const payload = {
    email: form.get('email').trim(),
    password: form.get('password')
  };
  if (mode === 'register') {
    payload.name = form.get('name').trim();
    payload.phone = form.get('phone').trim() || undefined;
  }
  const invitationToken = sessionStorage.getItem(invitationKey);
  if (invitationToken) payload.invitationToken = invitationToken;
  $('#auth-error').textContent = '';
  try {
    const result = await api(`/api/auth/${mode}`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    localStorage.setItem(tokenKey, result.token);
    sessionStorage.removeItem(invitationKey);
    state.user = result.user;
    await enterApp();
  } catch (error) {
    $('#auth-error').textContent = error.message;
  }
}

async function enterApp() {
  $('#auth-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  $('.mobile-add-button').classList.remove('hidden');
  await loadAll();
  startRealtimeSync();
}

function logout() {
  stopRealtimeSync();
  localStorage.removeItem(tokenKey);
  state.user = null;
  $('#app-view').classList.add('hidden');
  $('#auth-view').classList.remove('hidden');
  $('.mobile-add-button').classList.add('hidden');
}

async function syncAll() {
  if (!state.user || state.syncInFlight || document.visibilityState === 'hidden') return;
  state.syncInFlight = true;
  try {
    const sync = await api('/api/sync');
    state.books = sync.books;
    state.contacts = sync.contacts;
    state.loans = sync.loans;
    state.notifications = sync.notifications;
    state.messages = sync.messages;
    state.history = sync.history;
    renderAll();
    refreshActiveConversation();
  } catch (error) {
    if (error.message === 'Invalid or expired authentication token') {
      logout();
      return;
    }
    console.warn('Realtime sync failed', error);
  } finally {
    state.syncInFlight = false;
  }
}

function startRealtimeSync() {
  stopRealtimeSync();
  state.syncTimer = window.setInterval(syncAll, 5000);
}

function stopRealtimeSync() {
  if (state.syncTimer) window.clearInterval(state.syncTimer);
  state.syncTimer = null;
}

async function loadAll() {
  try {
    const [profile, books, contacts, loans, notifications, messages, history] = await Promise.all([
      api('/api/auth/profile'),
      api('/api/books'),
      api('/api/contacts'),
      api('/api/loans'),
      api('/api/notifications'),
      api('/api/messages'),
      api('/api/books/history')
    ]);
    state.user = profile.user;
    state.books = books.books;
    state.contacts = contacts.contacts;
    state.loans = loans.loans;
    state.notifications = notifications.notifications;
    state.messages = messages.messages;
    state.history = history.history;
    renderAll();
  } catch (error) {
    showToast(error.message);
  }
}

function renderAll() {
  $('#profile-name').textContent = state.user.name;
  $('#profile-email').textContent = state.user.email;
  $('#profile-button-initial').textContent = state.user.name?.charAt(0)?.toUpperCase() || 'L';
  const unreadNotifications = state.notifications.filter(item => !item.read_at).length;
  $('#notification-count').textContent = unreadNotifications;
  const unreadMessages = state.messages.filter(message => message.receiver_id === state.user.id && !message.read_at).length;
  $('#desktop-message-dot').classList.toggle('hidden', unreadMessages === 0);
  $('#footer-message-dot').classList.toggle('hidden', unreadMessages === 0);
  const activeLoans = state.loans.filter(loan => loan.status === 'active').length;
  const incomingLoans = state.loans.filter(loan =>
    loan.status === 'pending' &&
    (loan.requested_by_user_id
      ? loan.lender_id === state.user.id
      : loan.lender_id !== state.user.id)
  ).length;
  const hasActiveLoans = activeLoans > 0 || incomingLoans > 0;
  $('#borrowed-status-dot').classList.toggle('hidden', !hasActiveLoans);
  $('#footer-loan-status-dot').classList.toggle('hidden', !hasActiveLoans);
  $('#borrowed-status-dot').title = hasActiveLoans ? `${activeLoans} préstamo(s) activo(s)` : '';
  $('#footer-loan-status-dot').title = hasActiveLoans ? `${activeLoans} préstamo(s) activo(s)` : '';
  renderBooks();
  renderIncomingLoans();
  renderBorrowedSummary();
  renderContacts();
  renderLoans();
  renderHistory();
  renderMessages();
  if (state.map) renderMap();
}

function renderIncomingLoans() {
  const incoming = state.loans.filter(loan =>
    loan.status === 'pending' &&
    (loan.requested_by_user_id
      ? loan.lender_id === state.user.id
      : loan.lender_id !== state.user.id)
  );
  $('#incoming-loans-summary').classList.toggle('hidden', incoming.length === 0);
  $('#incoming-loan-dot').classList.toggle('hidden', incoming.length === 0);
  $('#incoming-loans-list').innerHTML = incoming.map(loan => `
    <article class="incoming-loan-item">
      <div>
        <strong>${escapeHtml(loan.book_title)}</strong>
        <span>${loan.requested_by_user_id
          ? `${escapeHtml(loan.borrower_name || loan.contact_name)} quiere pedirlo prestado`
          : `${escapeHtml(loan.lender_name)} quiere prestártelo`}</span>
        <span>Vence: ${formatDate(loan.due_date)}</span>
      </div>
      <div class="card-actions">
        <button data-accept-loan="${loan.id}">Aceptar</button>
        <button class="danger" data-reject-loan="${loan.id}">Rechazar</button>
      </div>
    </article>
  `).join('');
}

function openProfile() {
  const initial = state.user.name?.charAt(0)?.toUpperCase() || 'L';
  openModal('Mi perfil', `
    <div class="profile-summary">
      <div class="profile-avatar">${escapeHtml(initial)}</div>
      <dl>
        <div><dt>Nombre</dt><dd>${escapeHtml(state.user.name)}</dd></div>
        <div><dt>Email</dt><dd>${escapeHtml(state.user.email)}</dd></div>
        <div><dt>Teléfono</dt><dd>${escapeHtml(state.user.phone || 'No informado')}</dd></div>
        <div><dt>Versión</dt><dd>1.0.18</dd></div>
      </dl>
      <button id="profile-logout-button" class="secondary">Cerrar sesión</button>
    </div>
  `);
  $('#profile-logout-button').addEventListener('click', () => {
    closeModal();
    logout();
  });
}

function renderBorrowedSummary() {
  const borrowedBooks = state.books.filter(book => book.status === 'borrowed');
  const summary = $('#borrowed-summary');
  summary.classList.toggle('hidden', borrowedBooks.length === 0);
  $('#borrowed-summary-list').innerHTML = borrowedBooks.slice(0, 3).map(book => {
    const contact = state.contacts.find(item => item.id === book.current_contact_id);
    return `
      <article class="borrowed-summary-item" data-book-detail="${book.id}" tabindex="0" role="button">
        <div class="borrowed-summary-cover" style="background:${escapeHtml(book.cover_color || '#C85A32')}">${escapeHtml(book.title.slice(0, 2).toUpperCase())}</div>
        <div>
          <strong>${escapeHtml(book.title)}</strong>
          <span>Prestado por ${escapeHtml(book.lender_name || contact?.name || 'un lector')}</span>
        </div>
        <span class="borrowed-summary-date">${book.due_date ? `Devolver<br>${formatDate(book.due_date)}` : 'Sin fecha'}</span>
      </article>
    `;
  }).join('');
}

function renderBooks() {
  const query = $('#book-search').value.toLowerCase().trim();
  const books = state.books.filter(book => {
    const matchesFilter = state.filter === 'all' || book.status === state.filter;
    const contact = state.contacts.find(item => item.id === book.current_contact_id);
    return matchesFilter && [book.title, book.author, book.lender_name || contact?.name || ''].some(value =>
      value.toLowerCase().includes(query)
    );
  });

  $('#books-grid').innerHTML = books.length ? books.map(book => {
    const contact = state.contacts.find(item => item.id === book.current_contact_id);
    const pendingLoan = state.loans.find(loan =>
      loan.book_id === book.id && loan.status === 'pending'
    );
    const badge = pendingLoan
      ? `Pendiente de aceptación · ${pendingLoan.borrower_name || pendingLoan.contact_name || 'Contacto'}`
      : book.status === 'available'
        ? 'Disponible'
        : book.status === 'lent'
          ? `Prestado a ${contact?.name || 'un lector'}`
          : `Recibido de ${book.lender_name || contact?.name || 'un lector'}`;
    const hasActiveLoan = state.loans.some(loan =>
      loan.book_id === book.id && ['pending', 'active'].includes(loan.status)
    );
    const actions = pendingLoan
      ? `<button class="danger" data-cancel-loan="${pendingLoan.id}">Cancelar envío</button>`
      : book.status === 'available'
        ? `<button data-loan-book="${book.id}">Prestar</button>`
        : `<button data-return-loan="${book.id}">Registrar devolución</button>`;
    return `
      <article class="card book-card book-card-clickable" data-book-detail="${book.id}" tabindex="0" role="button" aria-label="Ver detalles de ${escapeHtml(book.title)}">
        <div class="book-cover" style="background:${escapeHtml(book.cover_color || '#C85A32')}">${escapeHtml(book.title)}</div>
        <div>
          <span class="badge ${book.status}">${escapeHtml(badge)}</span>
          <h3>${escapeHtml(book.title)}</h3>
          <p>${escapeHtml(book.author)}${book.due_date ? ` · Límite ${formatDate(book.due_date)}` : ''}</p>
          ${book.isbn ? `<p>ISBN: ${escapeHtml(book.isbn)}</p>` : ''}
          <div class="card-actions">
            ${actions}
            <button class="danger" data-delete-book="${book.id}" ${hasActiveLoan ? 'disabled title="Tiene un préstamo pendiente o activo"' : ''}>Eliminar</button>
          </div>
        </div>
      </article>`;
  }).join('') : '<div class="empty">No hay libros para este filtro.</div>';
}

function openBookDetails(id) {
  const book = state.books.find(item => item.id === id);
  if (!book) return;
  const contact = state.contacts.find(item => item.id === book.current_contact_id);
  const loan = state.loans.find(item => item.book_id === book.id && ['pending', 'active'].includes(item.status));
  const statusLabels = {
    available: 'Disponible',
    lent: 'Prestado',
    borrowed: 'Recibido en préstamo'
  };
  const loanStatusLabel = loan?.status === 'pending'
    ? (loan.lender_id === state.user.id ? 'Préstamo enviado' : 'Pendiente de aceptar')
    : loan?.status === 'active'
      ? (loan.lender_id === state.user.id ? 'Prestado' : 'Recibido')
      : loan?.status === 'returned'
        ? 'Devuelto'
        : loan?.status;
  const detailStatusLabel = loan?.status === 'pending'
    ? 'Pendiente de aceptación'
    : statusLabels[book.status] || book.status;
  const actions = [];
  if (book.status === 'available' && !loan) {
    actions.push(`<button class="primary" data-detail-loan="${book.id}">Prestar libro</button>`);
  }
  if (loan?.status === 'pending') {
    actions.push(`<button class="danger" data-detail-cancel="${loan.id}">Cancelar envío</button>`);
  }
  if (loan?.status === 'active') {
    actions.push(`<button class="secondary" data-detail-return="${loan.id}">Registrar devolución</button>`);
  }
  if (!loan) {
    actions.push(`<button class="danger" data-detail-delete="${book.id}">Eliminar libro</button>`);
  }

  openModal(book.title, `
    <div class="book-detail">
      <div class="book-detail-cover" style="background:${escapeHtml(book.cover_color || '#C85A32')}">
        ${escapeHtml(book.title)}
      </div>
      <div class="book-detail-info">
        <span class="badge ${book.status}">${escapeHtml(detailStatusLabel)}</span>
        <h3>${escapeHtml(book.title)}</h3>
        <p class="book-detail-author">${escapeHtml(book.author)}</p>
        <dl>
          <div><dt>ISBN</dt><dd>${escapeHtml(book.isbn || 'No informado')}</dd></div>
          <div><dt>Género</dt><dd>${escapeHtml(book.genre || 'No informado')}</dd></div>
          <div><dt>Propiedad</dt><dd>${book.ownership === 'mine' ? 'Es mío' : 'Me lo prestaron'}</dd></div>
          ${book.lender_name || contact ? `<div><dt>${loan?.status === 'pending' ? 'Enviado a' : book.status === 'lent' ? 'Prestado a' : 'Recibido de'}</dt><dd>${escapeHtml(loan?.status === 'pending' ? loan.borrower_name || loan.contact_name : book.lender_name || contact.name)}</dd></div>` : ''}
          ${book.due_date ? `<div><dt>Fecha límite</dt><dd>${formatDate(book.due_date)}</dd></div>` : ''}
          ${loan ? `<div><dt>Estado del préstamo</dt><dd>${escapeHtml(loanStatusLabel)}</dd></div>` : ''}
          <div><dt>Calificación</dt><dd>${book.user_rating ? `${book.user_rating} / 5` : 'Sin calificar'}</dd></div>
          ${book.average_rating ? `<div><dt>Promedio</dt><dd>${book.average_rating} / 5 (${book.rating_count} calificación${book.rating_count === 1 ? '' : 'es'})</dd></div>` : ''}
        </dl>
        <p class="rating-summary">Calificá este libro:</p>
        <div class="rating-row" aria-label="Calificación de 1 a 5">
          ${[1,2,3,4,5].map(value => `<button type="button" class="${book.user_rating === value ? 'selected' : ''}" data-rate-book="${book.id}" data-rating="${value}" aria-label="${value} estrellas">${value <= (book.user_rating || 0) ? '★' : '☆'}</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="card-actions detail-actions">${actions.join('')}</div>
  `);
}

async function deleteBook(id) {
  const book = state.books.find(item => item.id === id);
  if (!book) return;
  const identifier = book.isbn ? `ISBN ${book.isbn}` : `“${book.title}”`;
  if (!window.confirm(`¿Eliminar "${book.title}" (${identifier})?`)) return;

  try {
    await api(`/api/books/${id}`, { method: 'DELETE' });
    showToast('Libro eliminado');
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

function renderContacts() {
  $('#contacts-grid').innerHTML = state.contacts.length ? state.contacts.map(contact => `
    <article class="card contact-card-clickable" data-contact-detail="${contact.id}" tabindex="0" role="button">
      <span class="badge">${contact.linked_user_id ? 'Cuenta vinculada' : 'Contacto local'}</span>
      <h3>${escapeHtml(contact.name)}</h3>
      <p>${escapeHtml(contact.phone || contact.email)} · ${contact.favorite ? 'Favorito' : 'Contacto'}</p>
      <div class="card-actions">
        <button data-open-contact="${contact.id}">Ver detalles</button>
        <button data-toggle-favorite="${contact.id}">${contact.favorite ? 'Quitar favorito' : 'Marcar favorito'}</button>
        <button data-loan-contact="${contact.id}" ${!contact.linked_user_id ? 'disabled title="El receptor debe tener cuenta"' : ''}>Prestar</button>
        <button class="danger" data-delete-contact="${contact.id}" ${contact.active_loans > 0 ? 'disabled title="Tiene préstamos activos"' : ''}>Eliminar</button>
      </div>
    </article>
`).join('') : '<div class="empty">Todavía no agregaste contactos.</div>';
}

function renderLoans() {
  $('#loans-list').innerHTML = state.loans.length ? state.loans.map(loan => {
    const isRecipient = loan.lender_id !== state.user.id;
    const isRequestOwner = Boolean(loan.requested_by_user_id) && loan.lender_id === state.user.id;
    const isRequester = Boolean(loan.requested_by_user_id) && loan.requested_by_user_id === state.user.id;
    const statusLabel = loan.status === 'pending'
      ? (isRecipient ? 'Pendiente de aceptar' : 'Préstamo enviado')
      : loan.status === 'active'
        ? (isRecipient ? 'Recibido' : 'Prestado')
        : loan.status === 'returned'
          ? 'Devuelto'
          : loan.status;
    const actions = [];
    if (loan.status === 'pending' && (isRecipient || isRequestOwner)) {
      actions.push(`<button data-accept-loan="${loan.id}">${isRequestOwner ? 'Aceptar solicitud' : 'Confirmar recepción'}</button>`);
      actions.push(`<button class="danger" data-reject-loan="${loan.id}">Rechazar</button>`);
    }
    if (loan.status === 'pending' && (!isRecipient || isRequester)) actions.push(`<button class="danger" data-cancel-loan="${loan.id}">Cancelar</button>`);
    if (loan.status === 'active') actions.push(`<button data-return-loan="${loan.id}">Registrar devolución</button>`);
    return `
      <article class="card loan-card">
        <span class="badge ${loan.status === 'active' ? 'lent' : ''}">${escapeHtml(statusLabel)}</span>
        <h3>${escapeHtml(loan.book_title)}</h3>
        <div class="meta">
          <span>${isRecipient ? `Te lo prestó ${escapeHtml(loan.lender_name)}` : `Se lo prestaste a ${escapeHtml(loan.borrower_name || loan.contact_name)}`}</span>
          <span>Vence: ${formatDate(loan.due_date)}</span>
          ${loan.privacy_radius_meters ? `<span>Zona privada: ${loan.privacy_radius_meters} m</span>` : ''}
        </div>
        <div class="card-actions">${actions.join('')}</div>
      </article>`;
  }).join('') : '<div class="empty">No hay préstamos registrados.</div>';
}

function renderHistory() {
  $('#history-list').innerHTML = state.history.length ? state.history.map(item => `
    <article class="card">
      <span class="badge">${escapeHtml(item.type)}</span>
      <h3>${escapeHtml(item.book_title)}</h3>
      <p>${escapeHtml(item.contact_name || 'Biblioteca personal')} · ${new Date(item.occurred_at).toLocaleString('es-AR')}</p>
      <p>${escapeHtml(item.note || '')}</p>
    </article>
  `).join('') : '<div class="empty">El historial aparecerá cuando registres movimientos.</div>';
}

function initMap() {
  if (!window.L || state.map) return;
  state.map = L.map('map').setView([-34.6037, -58.3816], 12);
  const tileUrl = import.meta.env.VITE_MAP_TILE_URL ||
    'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png';
  L.tileLayer(tileUrl, {
    attribution: '&copy; OpenStreetMap contributors &copy; OSM France',
    maxZoom: 18
  }).addTo(state.map);
  renderMap();
}

function renderMap() {
  if (!state.map) return;
  state.mapLayers.forEach(layer => state.map.removeLayer(layer));
  state.mapLayers = [];
  const locations = state.loans.filter(loan => loan.status === 'active' && loan.latitude && loan.longitude);
  locations.forEach(loan => {
    const circle = L.circle([loan.latitude, loan.longitude], {
      radius: loan.privacy_radius_meters || 300,
      color: '#c85a32',
      fillColor: '#c85a32',
      fillOpacity: 0.18,
      weight: 2
    }).bindPopup(`<strong>${escapeHtml(loan.book_title)}</strong><br>Zona aproximada de 300 m`);
    circle.addTo(state.map);
    state.mapLayers.push(circle);
  });
  if (locations.length) state.map.fitBounds(L.featureGroup(state.mapLayers).getBounds().pad(0.35));
}

function showUserLocation(latitude, longitude) {
  if (!state.map) return;

  const existingUserCircle = state.mapLayers.find(layer => layer.options?.userLocation);
  if (existingUserCircle) state.map.removeLayer(existingUserCircle);

  const userCircle = L.circle([latitude, longitude], {
    radius: 300,
    color: '#2c221e',
    fillColor: '#2c221e',
    fillOpacity: 0.12,
    weight: 2,
    userLocation: true
  }).bindPopup('Tu zona aproximada (radio 300 m)');

  userCircle.addTo(state.map);
  state.mapLayers.push(userCircle);
  state.map.flyTo([latitude, longitude], 15);
}

async function loadMapLocations() {
  const result = await api('/api/loans/map');
  state.loans = state.loans.map(loan => {
    const location = result.locations.find(item => item.id === loan.id);
    return location ? { ...loan, ...location } : loan;
  });
  renderMap();
}

function openBookModal() {
  openModal('Agregar libro', `
    <form id="book-form" class="form-grid">
      <div class="scanner-panel">
        <div class="scanner-viewport">
          <video id="isbn-video" muted playsinline hidden></video>
          <div class="scanner-frame" aria-hidden="true"></div>
        </div>
        <p id="scanner-status">Escaneá el código de barras ISBN con la cámara.</p>
        <div class="scanner-actions">
          <button id="scan-isbn-button" type="button" class="primary">Escanear ISBN</button>
          <button id="stop-scan-button" type="button" class="secondary hidden">Cancelar escaneo</button>
        </div>
      </div>
      <label>ISBN
        <div class="form-row">
          <input name="isbn" placeholder="978..." />
          <button id="isbn-button" type="button" class="secondary">Buscar</button>
        </div>
      </label>
      <label>Título *<input name="title" required /></label>
      <label>Autor *<input name="author" required /></label>
      <div class="form-row">
        <label>Género<input name="genre" /></label>
        <label>Tipo<select name="ownership"><option value="mine">Es mío</option><option value="borrowed">Me lo prestaron</option></select></label>
      </div>
      <div id="borrowed-fields" class="form-grid hidden">
        <label>¿Quién te lo prestó?<select name="contactId">${state.contacts.map(contact => `<option value="${contact.id}">${escapeHtml(contact.name)}</option>`).join('')}</select></label>
        <label>Fecha límite<input name="dueDate" type="date" /></label>
      </div>
      <button class="primary" type="submit">Guardar libro</button>
    </form>
  `);
  const form = $('#book-form');
  $('#scan-isbn-button').addEventListener('click', startIsbnScanner);
  $('#stop-scan-button').addEventListener('click', stopScanner);
  form.elements.ownership.addEventListener('change', () => {
    const borrowed = form.elements.ownership.value === 'borrowed';
    $('#borrowed-fields').classList.toggle('hidden', !borrowed);
    form.elements.contactId.required = borrowed;
    form.elements.dueDate.required = borrowed;
  });
  $('#isbn-button').addEventListener('click', () => lookupIsbn(form.elements.isbn.value));
  form.addEventListener('submit', saveBook);
}

async function lookupIsbn(rawIsbn) {
  const isbn = rawIsbn.trim();
  if (!isbn) return showToast('Ingresá un ISBN');
  try {
    const result = await api(`/api/books/isbn/${encodeURIComponent(isbn)}`);
    const form = $('#book-form');
    form.elements.title.value = result.book.title || '';
    form.elements.author.value = result.book.author || '';
    form.elements.genre.value = result.book.genre || '';
    form.elements.isbn.value = result.book.isbn || isbn;
    showToast('Datos encontrados');
  } catch (error) {
    showToast(error.message);
  }
}

async function startIsbnScanner() {
  if (!window.isSecureContext) {
    showToast('La cámara requiere HTTPS. Abrí la URL HTTPS de Codespaces, no localhost.');
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    showToast('La cámara no está disponible. Ingresá el ISBN manualmente.');
    return;
  }

  const video = $('#isbn-video');
  const status = $('#scanner-status');
  const startButton = $('#scan-isbn-button');
  const stopButton = $('#stop-scan-button');

  try {
    state.scanner = new BrowserMultiFormatReader();
    state.scannerStream = await requestCameraStream();
    await optimizeScannerCamera(state.scannerStream);
    video.srcObject = state.scannerStream;
    video.hidden = false;
    startButton.classList.add('hidden');
    stopButton.classList.remove('hidden');
    status.textContent = 'Alineá el código de barras dentro del encuadre.';
    await video.play();
    await refocusScannerCamera(state.scannerStream);

    const scanPromise = state.scanner.decodeFromStream(state.scannerStream, video, (result, error) => {
      if (!result) {
        if (error?.name !== 'NotFoundException') console.warn(error);
        return;
      }

      const isbn = result.getText().replace(/[^0-9X]/gi, '').toUpperCase();
      if (!/^(?:\d{10}|\d{13})$/.test(isbn)) return;
      stopScanner();
      $('#book-form').elements.isbn.value = isbn;
      lookupIsbn(isbn);
    });
    scanPromise.catch(error => {
      if (error?.name !== 'AbortError' && state.scanner) {
        console.warn(error);
      }
    });
  } catch (error) {
    stopScanner();
    const messages = {
      NotAllowedError: 'Permiso de cámara denegado. Habilitalo en los ajustes del navegador.',
      PermissionDeniedError: 'Permiso de cámara denegado. Habilitalo en los ajustes del navegador.',
      NotFoundError: 'No se encontró una cámara disponible.',
      DevicesNotFoundError: 'No se encontró una cámara disponible.',
      NotReadableError: 'La cámara está siendo usada por otra aplicación.',
      AbortError: 'El navegador canceló el acceso a la cámara.',
      OverconstrainedError: 'La cámara no admite estas opciones. Probá con otro navegador.'
    };
    showToast(messages[error.name] || `No se pudo iniciar la cámara (${error.name || 'error desconocido'}).`);
  }
}

async function optimizeScannerCamera(stream) {
  const [track] = stream.getVideoTracks();
  if (!track) return;

  const capabilities = track.getCapabilities?.() || {};
  const constraints = {};
  if (capabilities.focusMode?.includes('continuous')) {
    constraints.focusMode = 'continuous';
  }
  if (capabilities.exposureMode?.includes('continuous')) {
    constraints.exposureMode = 'continuous';
  }
  if (capabilities.whiteBalanceMode?.includes('continuous')) {
    constraints.whiteBalanceMode = 'continuous';
  }
  if (capabilities.zoom) {
    constraints.zoom = Math.min(
      Math.max(capabilities.zoom.min || 1, 1.25),
      capabilities.zoom.max || 1.25
    );
  }

  if (Object.keys(constraints).length) {
    try {
      await track.applyConstraints(constraints);
    } catch (error) {
      console.warn('Advanced camera constraints are not supported', error);
    }
  }
}

async function refocusScannerCamera(stream) {
  const [track] = stream.getVideoTracks();
  if (!track) return;

  const capabilities = track.getCapabilities?.() || {};
  if (!capabilities.focusMode?.includes('continuous')) return;

  try {
    await track.applyConstraints({ focusMode: 'continuous' });
    await new Promise(resolve => window.setTimeout(resolve, 350));
    await track.applyConstraints({ focusMode: 'continuous', focusDistance: 0 });
  } catch (error) {
    console.warn('The camera could not be refocused', error);
  }
}

async function requestCameraStream() {
  const preferredConstraints = {
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 1920 },
      height: { ideal: 1080 },
      frameRate: { ideal: 30, max: 60 }
    },
    audio: false
  };

  try {
    return await navigator.mediaDevices.getUserMedia(preferredConstraints);
  } catch (error) {
    if (!['OverconstrainedError', 'NotFoundError', 'DevicesNotFoundError'].includes(error.name)) {
      throw error;
    }
    return navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment' },
      audio: false
    });
  }
}

function stopScanner() {
  try {
    state.scanner?.reset();
  } catch (error) {
    console.warn(error);
  }
  state.scanner = null;
  state.scannerStream?.getTracks().forEach(track => track.stop());
  state.scannerStream = null;

  const video = $('#isbn-video');
  const status = $('#scanner-status');
  const startButton = $('#scan-isbn-button');
  const stopButton = $('#stop-scan-button');
  if (video) {
    video.pause();
    video.srcObject = null;
    video.hidden = true;
  }
  if (status) status.textContent = 'Escaneá el código de barras ISBN con la cámara.';
  if (startButton) startButton.classList.remove('hidden');
  if (stopButton) stopButton.classList.add('hidden');
}

async function saveBook(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const ownership = form.get('ownership');
  const payload = {
    title: form.get('title').trim(),
    author: form.get('author').trim(),
    genre: form.get('genre').trim() || null,
    isbn: form.get('isbn').trim() || null,
    ownership,
    contactId: ownership === 'borrowed' ? form.get('contactId') : null,
    dueDate: ownership === 'borrowed' ? form.get('dueDate') : null
  };
  try {
    await api('/api/books', { method: 'POST', body: JSON.stringify(payload) });
    closeModal();
    showToast('Libro agregado');
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

function openContactModal() {
  openModal('Nuevo contacto', `
    <form id="contact-form" class="form-grid">
      <label>Nombre *<input name="name" required minlength="2" /></label>
      <div class="form-row">
        <label>Teléfono<input name="phone" inputmode="numeric" pattern="[0-9]{8,15}" /></label>
        <label>Email<input name="email" type="email" /></label>
      </div>
      <label class="checkbox-row"><input name="favorite" type="checkbox" checked /> Marcar como favorito</label>
      <button type="button" id="import-contact-button" class="secondary">Importar desde agenda</button>
      <button class="primary" type="submit">Guardar contacto</button>
    </form>
  `);
  $('#import-contact-button').addEventListener('click', importFromPhoneContacts);
  $('#contact-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const payload = {
      name: form.get('name').trim(),
      phone: form.get('phone').trim() || undefined,
      email: form.get('email').trim() || undefined,
      favorite: form.has('favorite')
    };
    try {
      await api('/api/contacts', { method: 'POST', body: JSON.stringify(payload) });
      closeModal();
      showToast('Contacto agregado');
      await loadAll();
    } catch (error) {
      showToast(error.message);
    }
  });
}

async function importFromPhoneContacts() {
  if (!('contacts' in navigator) || !('ContactsManager' in window)) {
    showToast('Tu navegador no permite importar contactos. Podés cargarlos manualmente.');
    return;
  }

  try {
    const selectedContacts = await navigator.contacts.select(['name', 'tel', 'email'], {
      multiple: true
    });
    if (!selectedContacts?.length) return;

    let imported = 0;
    for (const selected of selectedContacts) {
      const payload = {
        name: selected.name?.[0]?.trim(),
        phone: selected.tel?.[0]?.replace(/\D/g, '') || undefined,
        email: selected.email?.[0]?.trim().toLowerCase() || undefined,
        favorite: true
      };
      if (!payload.name || (!payload.phone && !payload.email)) continue;

      try {
        await api('/api/contacts', {
          method: 'POST',
          body: JSON.stringify(payload)
        });
        imported += 1;
      } catch (error) {
        if (!error.message.includes('already exists')) continue;
        throw error;
      }
    }

    closeModal();
    showToast(imported ? `${imported} contacto(s) importado(s)` : 'Esos contactos ya estaban agregados');
    await loadAll();
  } catch (error) {
    if (error.name === 'AbortError') return;
    showToast(error.message || 'No se pudo acceder a la agenda');
  }
}

async function deleteContact(id) {
  const contact = state.contacts.find(item => item.id === id);
  if (!contact) return;
  if (!window.confirm(`¿Eliminar a ${contact.name} de tus contactos?`)) return;

  try {
    await api(`/api/contacts/${id}`, { method: 'DELETE' });
    showToast('Contacto eliminado');
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function openContactDetails(id) {
  const cachedContact = state.contacts.find(item => item.id === id);
  openModal(cachedContact?.name || 'Detalle del contacto', '<p class="rating-summary">Cargando los datos del contacto y su biblioteca...</p>');
  try {
    const result = await api(`/api/contacts/${id}`);
    const contact = result.contact;
    const books = result.books || [];
    openModal(contact.name, `
      <div class="contact-detail">
        <div class="contact-detail-header">
          <div class="contact-avatar">${escapeHtml(contact.name.charAt(0).toUpperCase())}</div>
          <div>
            <span class="badge">${contact.linked_user_id ? 'Cuenta vinculada' : 'Contacto local'}</span>
            <p>${escapeHtml(contact.phone || contact.email || 'Sin contacto')}</p>
            ${contact.email && contact.phone ? `<p>${escapeHtml(contact.email)}</p>` : ''}
          </div>
        </div>
        ${contact.linked_user_id ? `
          <div>
            <h3>Biblioteca disponible</h3>
            <p class="rating-summary">${books.length ? `${books.length} libro(s) disponible(s) para solicitar.` : 'Este contacto no tiene libros disponibles en este momento.'}</p>
          </div>
          ${books.length ? `
            <form id="request-loan-form" class="form-grid">
              <label>Libro
                <select name="bookId" required>
                  ${books.map(book => `<option value="${book.id}">${escapeHtml(book.title)} — ${escapeHtml(book.author || 'Autor desconocido')}</option>`).join('')}
                </select>
              </label>
              <label>¿Hasta qué fecha lo querés?
                <input name="dueDate" type="date" min="${toLocalDateInput(1)}" value="${toLocalDateInput(15)}" required />
              </label>
              <button class="primary" type="submit">Solicitar préstamo</button>
            </form>
          ` : ''}
        ` : '<p class="rating-summary">El contacto debe tener una cuenta vinculada para ver su biblioteca y solicitar préstamos.</p>'}
      </div>
    `);
    if (contact.linked_user_id && books.length) {
      $('#request-loan-form').addEventListener('submit', async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        try {
          await api('/api/loans/request', {
            method: 'POST',
            body: JSON.stringify({
              bookId: form.get('bookId'),
              contactId: id,
              dueDate: form.get('dueDate')
            })
          });
          closeModal();
          showToast('Solicitud enviada al dueño del libro');
          await loadAll();
        } catch (error) {
          showToast(error.message);
        }
      });
    }
  } catch (error) {
    $('#modal-body').innerHTML = `
      <div class="contact-detail">
        <p>No pudimos cargar los detalles de este contacto.</p>
        <p class="rating-summary">${escapeHtml(error.message || 'Error de conexión')}</p>
        <button class="secondary" data-retry-contact="${id}">Reintentar</button>
      </div>
    `;
  }
}

function openLoanModal(bookId = '', contactId = '') {
  const availableBooks = state.books.filter(book => book.status === 'available' && book.ownership === 'mine');
  const linkedContacts = state.contacts.filter(contact => contact.linked_user_id);
  if (!availableBooks.length) return showToast('No tenés libros disponibles');
  if (!linkedContacts.length) return showToast('Necesitás un contacto con cuenta');
  const defaultDate = toLocalDateInput(15);
  openModal('Registrar préstamo', `
    <form id="loan-form" class="form-grid">
      <label>Libro<select name="bookId">${availableBooks.map(book => `<option value="${book.id}" ${book.id === bookId ? 'selected' : ''}>${escapeHtml(book.title)}</option>`).join('')}</select></label>
      <label>Receptor<select name="contactId">${linkedContacts.map(contact => `<option value="${contact.id}" ${contact.id === contactId ? 'selected' : ''}>${escapeHtml(contact.name)}</option>`).join('')}</select></label>
      <label>Fecha límite<input name="dueDate" type="date" value="${defaultDate}" required /></label>
      <label class="checkbox-row"><input name="captureGps" type="checkbox" /> Compartir zona aproximada de 300 m (opcional)</label>
      <button class="primary" type="submit">Crear solicitud</button>
    </form>
  `);
  $('#loan-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await api('/api/loans', {
        method: 'POST',
        body: JSON.stringify({
          bookId: form.get('bookId'),
          contactId: form.get('contactId'),
          dueDate: form.get('dueDate'),
          captureGps: form.has('captureGps')
        })
      });
      closeModal();
      showToast('Solicitud creada');
      await loadAll();
    } catch (error) {
      showToast(error.message);
    }
  });
}

async async function acceptLoan(id) {
  let coordinates = {};
  const loan = state.loans.find(item => item.id === id);
  if (loan?.capture_gps) {
    try {
      const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000 }));
      coordinates = { latitude: position.coords.latitude, longitude: position.coords.longitude };
    } catch {
      showToast('Continuando sin ubicación compartida');
    }
  }
  try {
    await api(`/api/loans/${id}/accept`, { method: 'POST', body: JSON.stringify(coordinates) });
    showToast(loan?.requested_by_user_id ? 'Solicitud aceptada: el préstamo ya está activo' : 'Recepción confirmada');
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function performLoanAction(id, action, successMessage) {
  try {
    await api(`/api/loans/${id}/${action}`, { method: 'POST' });
    showToast(successMessage || (action === 'cancel' ? 'Solicitud cancelada' : 'Devolución registrada'));
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function returnBook(bookId) {
  const loan = state.loans.find(item => item.book_id === bookId && item.status === 'active');
  if (!loan) return showToast('No se encontró el préstamo activo');
  await performLoanAction(loan.id, 'return');
}

async function toggleFavorite(id) {
  try {
    await api(`/api/contacts/${id}/favorite`, { method: 'PATCH' });
    await loadAll();
  } catch (error) {
    showToast(error.message);
  }
}

async function showNotifications() {
  openModal('Notificaciones', state.notifications.length ? `
    <div class="notification-actions">
      <button id="clear-notifications" class="delete-chat-button">Borrar todas</button>
    </div>
    <div class="stack-list">${state.notifications.map(item => `
      <article class="card">
        <h4>${escapeHtml(item.title)}</h4>
        <p>${escapeHtml(item.message)}</p>
        <div class="card-actions">
          ${item.read_at ? '' : `<button class="secondary" data-read-notification="${item.id}">Marcar como leída</button>`}
          <button class="delete-chat-button" data-delete-notification="${item.id}">Borrar</button>
        </div>
      </article>
    `).join('')}</div>
  ` : '<div class="empty">No hay notificaciones.</div>');
  $('#clear-notifications')?.addEventListener('click', async () => {
    await api('/api/notifications', { method: 'DELETE' });
    closeModal();
    await loadAll();
  });
}

function switchView(view) {
  $$('.view').forEach(element => element.classList.toggle('active', element.id === `view-${view}`));
  $$('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  const metadata = {
    library: ['Mi biblioteca', 'Tus libros y préstamos'],
    loans: ['Préstamos', 'Solicitudes y devoluciones'],
    map: ['Mapa privado', 'Solo se muestra un radio aproximado'],
    contacts: ['Mis contactos', 'Agenda personal sin solicitudes'],
    history: ['Historial', 'Actividad registrada e inmutable'],
    messages: ['Mensajes', 'Conversaciones con tus contactos']
  };
  $('#page-title').textContent = metadata[view][0];
  $('#page-subtitle').textContent = metadata[view][1];
  closeMobileMenu();
  updateMobileAction(view);
  if (view === 'map') {
    window.setTimeout(() => {
      initMap();
      loadMapLocations().catch(error => showToast(error.message));
    }, 50);
  }

  function updateMobileAction(view) {
    const button = $('.mobile-add-button');
    const actions = {
      library: { action: 'open-book-modal', label: 'Agregar Libro', icon: '＋' },
      loans: { action: 'open-loan-modal', label: 'Nuevo préstamo', icon: '＋' },
      map: { action: 'locate-user', label: 'Mi ubicación', icon: '⌖' },
      contacts: { action: 'open-contact-modal', label: 'Agregar / importar usuario', icon: '＋' },
      messages: { action: 'new-message', label: 'Nuevo mensaje', icon: '＋' }
    };
    const selected = actions[view] || actions.library;
    button.dataset.action = selected.action;
    button.setAttribute('aria-label', selected.label);
    button.innerHTML = `<span aria-hidden="true">${selected.icon}</span><span>${selected.label}</span>`;
  }
}

function toggleMobileMenu() {
  const panel = $('#mobile-menu-panel');
  const button = $('#mobile-menu-button');
  const isHidden = panel.classList.toggle('hidden');
  button.setAttribute('aria-expanded', String(!isHidden));
  button.setAttribute('aria-label', isHidden ? 'Abrir menú' : 'Cerrar menú');
}

function closeMobileMenu() {
  $('#mobile-menu-panel').classList.add('hidden');
  $('#mobile-menu-button').setAttribute('aria-expanded', 'false');
  $('#mobile-menu-button').setAttribute('aria-label', 'Abrir menú');
}

document.addEventListener('click', event => {
  const target = event.target.closest('[data-view]');
  if (target) switchView(target.dataset.view);
  if (event.target.closest('[data-borrowed-only]')) {
    state.filter = 'borrowed';
    $$('[data-book-filter]').forEach(button => button.classList.toggle('active', button.dataset.bookFilter === 'borrowed'));
    renderBooks();
  }

  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'open-book-modal') openBookModal();
  if (action === 'open-contact-modal') openContactModal();
  if (action === 'open-loan-modal') openLoanModal();
  if (action === 'open-profile') openProfile();
  if (action === 'open-notifications') showNotifications();
  if (action === 'new-message') openNewMessage();
  if (action === 'invite-friend') inviteFriend();
  if (action === 'locate-user') locateUser();
  const conversation = event.target.closest('[data-conversation]');
  if (conversation && event.target.closest('button')) openConversation(conversation.dataset.conversation);
  const deleteConversationButton = event.target.closest('[data-delete-conversation]');
  if (deleteConversationButton) deleteConversation(deleteConversationButton.dataset.deleteConversation);
  const rating = event.target.closest('[data-rate-book]');
  if (rating) rateBook(rating.dataset.rateBook, Number(rating.dataset.rating));

  const loanBook = event.target.closest('[data-loan-book]');
  if (loanBook) openLoanModal(loanBook.dataset.loanBook);
  const deleteBookButton = event.target.closest('[data-delete-book]');
  if (deleteBookButton) deleteBook(deleteBookButton.dataset.deleteBook);
  const detailLoan = event.target.closest('[data-detail-loan]');
  if (detailLoan) {
    closeModal();
    openLoanModal(detailLoan.dataset.detailLoan);
  }
  const detailReturn = event.target.closest('[data-detail-return]');
  if (detailReturn) performLoanAction(detailReturn.dataset.detailReturn, 'return');
  const detailDelete = event.target.closest('[data-detail-delete]');
  if (detailDelete) {
    closeModal();
    deleteBook(detailDelete.dataset.detailDelete);
  }
  const detailCancel = event.target.closest('[data-detail-cancel]');
  if (detailCancel) {
    closeModal();
    performLoanAction(detailCancel.dataset.detailCancel, 'cancel');
  }
  const bookDetail = event.target.closest('[data-book-detail]');
  if (bookDetail && !event.target.closest('button')) {
    openBookDetails(bookDetail.dataset.bookDetail);
  }
  const loanContact = event.target.closest('[data-loan-contact]');
  if (loanContact) openLoanModal('', loanContact.dataset.loanContact);
  const accept = event.target.closest('[data-accept-loan]');
  if (accept) acceptLoan(accept.dataset.acceptLoan);
  const cancel = event.target.closest('[data-cancel-loan]');
  if (cancel) performLoanAction(cancel.dataset.cancelLoan, 'cancel');
  const reject = event.target.closest('[data-reject-loan]');
  if (reject) performLoanAction(reject.dataset.rejectLoan, 'cancel', 'Préstamo rechazado');
  const returned = event.target.closest('[data-return-loan]');
  if (returned) {
    const loan = state.loans.find(item =>
      item.status === 'active' &&
      (item.id === returned.dataset.returnLoan || item.book_id === returned.dataset.returnLoan)
    );
    if (loan) performLoanAction(loan.id, 'return');
  }
  const favorite = event.target.closest('[data-toggle-favorite]');
  if (favorite) toggleFavorite(favorite.dataset.toggleFavorite);
  const remove = event.target.closest('[data-delete-contact]');
  if (remove) deleteContact(remove.dataset.deleteContact);
  const retryContact = event.target.closest('[data-retry-contact]');
  if (retryContact) openContactDetails(retryContact.dataset.retryContact);
  const read = event.target.closest('[data-read-notification]');
  if (read) api(`/api/notifications/${read.dataset.readNotification}/read`, { method: 'PATCH' })
    .then(loadAll)
    .then(closeModal)
    .catch(error => showToast(error.message));
  const deleteNotification = event.target.closest('[data-delete-notification]');
  if (deleteNotification) {
    api(`/api/notifications/${deleteNotification.dataset.deleteNotification}`, { method: 'DELETE' })
      .then(showNotifications)
      .then(loadAll)
      .catch(error => showToast(error.message));
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  if (event.target.dataset?.bookDetail !== undefined) {
    event.preventDefault();
    openBookDetails(event.target.dataset.bookDetail);
    return;
  }
  if (event.target.dataset?.contactDetail !== undefined) {
    event.preventDefault();
    openContactDetails(event.target.dataset.contactDetail);
  }
});

$('#contacts-grid').addEventListener('click', event => {
  const detailsButton = event.target.closest('[data-open-contact]');
  if (detailsButton) {
    event.stopPropagation();
    openContactDetails(detailsButton.dataset.openContact);
    return;
  }
  const contactCard = event.target.closest('[data-contact-detail]');
  if (contactCard && !event.target.closest('button')) {
    openContactDetails(contactCard.dataset.contactDetail);
  }
});

$('#auth-form').addEventListener('submit', handleAuth);
$$('[data-auth-tab]').forEach(button => button.addEventListener('click', () => setAuthMode(button.dataset.authTab)));
$('#logout-button').addEventListener('click', logout);
$('#modal-close').addEventListener('click', closeModal);
$('#modal').addEventListener('click', event => {
  if (event.target === $('#modal')) closeModal();
});
$('#notifications-button').addEventListener('click', showNotifications);
$('#profile-button').addEventListener('click', openProfile);
$('#mobile-menu-button').addEventListener('click', toggleMobileMenu);
document.addEventListener('click', event => {
  if (!event.target.closest('#mobile-menu-panel') && !event.target.closest('#mobile-menu-button')) {
    closeMobileMenu();
  }
});
$('#book-search').addEventListener('input', renderBooks);
$$('[data-book-filter]').forEach(button => button.addEventListener('click', () => {
  state.filter = button.dataset.bookFilter;
  $$('[data-book-filter]').forEach(item => item.classList.toggle('active', item === button));
  renderBooks();
}));
$('#locate-button').addEventListener('click', () => {
  locateUser();
});

function locateUser() {
  if (!navigator.geolocation) return showToast('Tu navegador no soporta geolocalización');
  navigator.geolocation.getCurrentPosition(
    position => showUserLocation(position.coords.latitude, position.coords.longitude),
    () => showToast('No pudimos acceder a tu ubicación')
  );
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    stopRealtimeSync();
  } else if (state.user) {
    syncAll();
    startRealtimeSync();
  }
});

setAuthMode('login');
updateMobileAction('library');
const invitationToken = new URLSearchParams(window.location.search).get('invite');
if (invitationToken) {
  sessionStorage.setItem(invitationKey, invitationToken);
  setAuthMode('register');
  api(`/api/invitations/${encodeURIComponent(invitationToken)}`)
    .then(result => {
      $('#auth-error').textContent = `Te invitó ${result.invitation.inviter_name}. Creá tu cuenta para conectar.`;
    })
    .catch(error => {
      sessionStorage.removeItem(invitationKey);
      $('#auth-error').textContent = error.message;
    });
}
if (localStorage.getItem(tokenKey)) enterApp();
