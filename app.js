import { createStore, isConfigured, MAX_FILE_BYTES, remainingUploadFiles, readAuthReturnError } from './data.js?v=google-1';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icons = {
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/>',
  comment: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  pin: '<path d="M21 10c0 7-9 12-9 12S3 17 3 10a9 9 0 1 1 18 0Z"/><circle cx="12" cy="10" r="3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  photo: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 10.5 6.8-4M8.6 13.5l6.8 4"/>',
  trash: '<path d="M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/><circle cx="9" cy="7" r="4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 11h18"/>',
  refresh: '<path d="M21 3v6h-6M3 21v-6h6M3.5 9a9 9 0 0 1 14.8-4L21 9M3 15l2.7 4A9 9 0 0 0 20.5 15"/>',
};
const icon = name => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.photo}</svg>`;
const btn = (action, label, options = '') => `<button type="button" class="button secondary" data-action="${action}" ${options}>${label}</button>`;
const action = (name, label, id, symbol = '') => `<button type="button" class="button ghost" data-action="${name}" data-id="${esc(id)}">${symbol ? icon(symbol) : ''}${label}</button>`;
const initial = name => String(name || 'Traveller').trim().slice(0,1).toUpperCase();
const authorName = author => author?.display_name || 'Traveller';
const avatar = name => `<span class="avatar" aria-hidden="true">${esc(initial(name))}</span>`;
const dateLabel = value => { if (!value) return ''; const d = new Date(value.length === 10 ? `${value}T12:00:00` : value); return Number.isNaN(d.valueOf()) ? '' : d.toLocaleDateString(undefined, {month:'short',day:'numeric',year:'numeric'}); };
const dayKey = value => { const d = new Date(value || Date.now()); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const localTime = value => { const d = new Date(value || Date.now()); return `${dayKey(d.toISOString())}T${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`; };
const sizeLabel = n => n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`;
const safeUrl = value => { try { const u = new URL(value); return (u.protocol === 'blob:' || (u.protocol === 'https:' && (u.hostname.endsWith('.supabase.co') || u.hostname === 'images.unsplash.com'))) ? u.href : ''; } catch { return ''; } };
const state = { store:null, trips:[], tripId:null, data:null, loadedAt:0, tab:'feed', filter:'', contributor:'', type:'all', loading:false, loadId:0, refreshId:0, lifecycle:0, busy:false, composer:null, modalUrls:[], authUnsub:null, authBusy:false, authError:'' };
let toastTimer;

function toast(message, error = false) {
  $('toast').hidden = false;
  $('toast').textContent = message;
  $('toast').className = `toast visible${error ? ' error' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').className = 'toast'; $('toast').hidden = true; }, error ? 9000 : 4500);
}
function report(error) { console.error(error); toast(error?.message || 'Something went wrong. Please try again.', true); }
function selectionKey() { return `wwh-trip:${state.store?.mode}:${state.store?.user?.id || ''}`; }
function currentMember() { return state.data?.members.find(m => m.user_id === state.store.user?.id); }
function ownMedia() { return (state.data?.media || []).filter(m => m.user_id === state.store.user?.id); }
function mediaMarkup(media, extra = '') {
  const url = safeUrl(media.url);
  if (!url) return `<div class="media-unavailable">${icon('photo')}<span>Preview unavailable</span></div>`;
  if (media.mime_type?.startsWith('video/')) return `<video src="${esc(url)}" controls playsinline preload="metadata" ${extra}></video>`;
  if (/image\/(heic|heif)/.test(media.mime_type || '')) return `<div class="media-unavailable">${icon('photo')}<span>HEIC original · open to download</span></div>`;
  return `<img src="${esc(url)}" alt="${esc(media.filename || media.location || 'Trip photo')}" loading="lazy" decoding="async" ${extra}>`;
}
function updateShell() {
  const store = state.store;
  $('connection-banner').innerHTML = store.mode === 'demo'
    ? `<span><strong>Preview mode.</strong> Sample photos and changes stay on this device.</span><button class="button ghost" data-action="setup">Set up sharing</button>`
    : !navigator.onLine ? `<span><strong>You're offline.</strong> Drafts stay on this device. Reconnect to load or share memories.</span>`
    : `<span>${icon('lock')} Your trips are visible to their members.</span>`;
  $('connection-banner').className = `connection-banner ${store.mode === 'demo' ? 'demo' : 'cloud'}`;
  $('trip-select').innerHTML = state.trips.length ? state.trips.map(t => `<option value="${esc(t.id)}" ${t.id === state.tripId ? 'selected' : ''}>${esc(t.name)}</option>`).join('') : '<option>No trip selected</option>';
  $('trip-select').disabled = !state.trips.length;
  if ($('account-name')) $('account-name').textContent = store.user?.display_name || store.user?.user_metadata?.display_name || (store.user ? 'Your account' : 'Sign in');
  if ($('account-avatar')) $('account-avatar').textContent = initial($('account-name')?.textContent);
  document.querySelectorAll('[data-action="nav"]').forEach(el => { const active = el.dataset.tab === state.tab; el.classList.toggle('active',active); if(active) el.setAttribute('aria-current','page'); else el.removeAttribute('aria-current'); });
  document.querySelectorAll('[data-action="new-post"], [data-action="upload"]').forEach(el => { el.disabled = !store.user || !state.tripId || state.loading; });
}
async function init(mode = 'auto') {
  const lifecycle = ++state.lifecycle;
  state.authBusy = false;
  state.loadId++; state.refreshId++; state.loading = false;
  state.authUnsub?.();
  state.store?.dispose();
  const store = createStore(mode);
  state.store = store;
  state.data = null;
  state.loadedAt = 0;
  state.trips = [];
  state.tripId = null;
  await store.init();
  if (lifecycle !== state.lifecycle) { store.dispose(); return; }
  let previousUserId = store.user?.id;
  const unsubscribe = store.onAuthChange(() => setTimeout(() => {
    if (store !== state.store) return;
    if (store.user?.id !== previousUserId) {
      previousUserId = store.user?.id;
      state.loadId++; state.refreshId++; state.loading = false;
      state.data = null; state.trips = []; state.tripId = null;
      // Another tab can sign this account out while a dialog is open.
      // Persist its account-scoped draft, then remove private dialog content.
      if ($('modal').open) { state.busy = false; closeModal(); }
      render();
    }
    refreshTrips().catch(report);
  }, 0));
  state.authUnsub = typeof unsubscribe === 'function' ? unsubscribe : null;
  await refreshTrips();
}
async function refreshTrips() {
  const store = state.store, userId = store.user?.id, refreshId = ++state.refreshId;
  if (!userId) { state.loadId++; state.loading = false; state.trips = []; state.tripId = null; state.data = null; updateShell(); renderAuth(); return; }
  const trips = await store.getTrips();
  if (store !== state.store || store.user?.id !== userId || refreshId !== state.refreshId) return;
  state.trips = trips;
  const saved = localStorage.getItem(selectionKey());
  state.tripId = state.trips.find(t => t.id === state.tripId)?.id || state.trips.find(t => t.id === saved)?.id || state.trips[0]?.id || null;
  updateShell();
  if (!state.tripId) { state.data = null; render(); }
  else await loadTrip();
  if (store !== state.store || store.user?.id !== userId || refreshId !== state.refreshId) return;
  const invite = sessionStorage.getItem('wwh-pending-invite');
  if (invite && state.store.mode === 'cloud') { sessionStorage.removeItem('wwh-pending-invite'); openJoin(invite); }
}
async function loadTrip() {
  const token = ++state.loadId, tripId = state.tripId, store = state.store, userId = store.user?.id;
  if (!tripId || !userId) return;
  state.loading = true;
  updateShell();
  $('view').setAttribute('aria-busy','true');
  try {
    const data = await store.getTripData(tripId);
    if (token !== state.loadId || store !== state.store || store.user?.id !== userId || tripId !== state.tripId) return;
    state.data = data;
    state.loadedAt = Date.now();
    localStorage.setItem(selectionKey(),tripId);
    render();
  } finally { if (token === state.loadId) { state.loading = false; $('view').removeAttribute('aria-busy'); updateShell(); } }
}
function heading(eyebrow, title, subtitle = '') {
  return `<div class="page-heading"><div><p class="eyebrow">${eyebrow}</p><h1>${title}</h1>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}</div></div>`;
}
function render() {
  updateShell();
  if (!state.store.user) return renderAuth();
  if (!state.data || !state.tripId) {
    $('context').innerHTML = '';
    $('view').innerHTML = `${heading('A PLACE FOR YOUR PEOPLE','Every trip has a story.','Bring everyone’s photos and little moments together.')}<div class="empty-state">${icon('people')}<h2>Start your first shared trip</h2><p>Create a private space, then invite your travelling companions.</p><div class="dialog-actions">${btn('create-trip','Create a trip')}${btn('join','Join a trip')}</div></div>`;
    return;
  }
  const { trip, media, posts, members } = state.data;
  const dates = [dateLabel(trip.start_date),dateLabel(trip.end_date)].filter(Boolean).join(' – ');
  $('context').innerHTML = `<section class="trip-summary"><p class="eyebrow">THE TRIP</p><h2>${esc(trip.name)}</h2>${dates ? `<p class="muted">${icon('calendar')}${dates}</p>` : ''}<p>${esc(trip.description || 'Different perspectives. Shared memories.')}</p><div class="stats"><div class="stat"><strong>${media.length}</strong><span>photos & videos</span></div><div class="stat"><strong>${posts.length}</strong><span>posts</span></div></div><div class="people-stack">${members.slice(0,5).map(m => avatar(m.display_name)).join('')}<span>${members.length} ${members.length === 1 ? 'traveller' : 'travellers'}</span></div>${btn('nav','View group','data-tab="group"')}</section><section class="sidebar-note"><p class="eyebrow">THE WHOLE CAMERA ROLL</p><h3>All the photos. A few good stories.</h3><p class="muted">Upload a whole batch to the gallery, then choose your favourites for a post.</p>${btn('upload',`${icon('plus')} Add photos`)}</section><section class="sidebar-note"><h3>Take us with you</h3><p class="muted">On iPhone, open in Safari and use Share → Add to Home Screen.</p>${btn('install','How to install')}</section>`;
  if (state.tab === 'gallery') renderGallery();
  else if (state.tab === 'timeline') renderTimeline();
  else if (state.tab === 'group') renderGroup();
  else renderFeed();
}
function renderFeed() {
  const { posts, media, trip } = state.data;
  $('view').innerHTML = `${heading('TOGETHER, SOMEWHERE','The little things, kept.','Your shared travel journal. Every perspective welcome.')}<section class="hero-card"><div><span class="badge">${icon('lock')} ${state.store.mode === 'demo' ? 'Sample trip' : 'Private trip'}</span><h2>${esc(trip.name)}</h2><p>${esc(trip.description || 'A place for the moments between the destinations.')}</p><button class="button primary" data-action="new-post">${icon('plus')} Share a moment</button></div><div class="hero-photos" aria-hidden="true">${media.slice(0,3).map(m => `<div>${mediaMarkup(m)}</div>`).join('')}</div></section><div class="section-heading"><h2>Latest moments</h2><button class="button ghost" data-action="refresh">${icon('refresh')} Refresh</button></div>${posts.length ? posts.map(postCard).join('') : `<div class="empty-state">${icon('photo')}<h2>What happened today?</h2><p>A photo, a funny encounter, a place you want to remember.</p>${btn('new-post','Write the first post')}</div>`}`;
}
function postCard(post) {
  const name = authorName(post.author), liked = post.likes.includes(state.store.user.id);
  return `<article class="post-card" id="post-${esc(post.id)}"><div class="post-head">${avatar(name)}<div><strong>${esc(name)}</strong><p class="muted">${esc(post.location || 'Somewhere together')} <span aria-hidden="true">·</span> ${dateLabel(post.taken_at || post.created_at)}</p></div>${post.user_id === state.store.user.id ? `<button class="icon-button" data-action="delete-post" data-id="${esc(post.id)}" aria-label="Delete this post">${icon('trash')}</button>` : ''}</div>${post.media.length ? `<div class="post-media ${post.media.length > 1 ? 'multiple' : ''}">${post.media.map(m => m.mime_type?.startsWith('video/') ? mediaMarkup(m) : `<button class="media-open" data-action="media" data-id="${esc(m.id)}" aria-label="Open ${esc(m.filename)}">${mediaMarkup(m)}</button>`).join('')}</div>` : ''}<div class="post-body"><p>${esc(post.body || (post.media.length ? '' : 'The photos in this post have been removed.'))}</p></div><div class="post-actions"><button class="button ghost ${liked ? 'liked' : ''}" aria-pressed="${liked}" data-action="like" data-id="${esc(post.id)}">${icon('heart')}<span>${post.likes.length || ''} ${liked ? 'Liked' : 'Like'}</span></button>${action('comments',`${post.comments.length ? post.comments.length + ' ' : ''}Comments`,post.id,'comment')}</div>${post.comments.length ? `<div class="comment-list">${post.comments.slice(-2).map(c => `<div class="comment"><strong>${esc(authorName(c.author))}</strong> <span>${esc(c.body)}</span></div>`).join('')}</div>` : ''}</article>`;
}
function renderGallery() {
  const { media, members } = state.data;
  $('view').innerHTML = `${heading('EVERYONE’S CAMERA ROLL','The shared gallery.','Keep originals together. Uploading here does not create a post.')}<div class="gallery-toolbar"><label class="search-field"><span class="sr-only">Search photos</span><input id="gallery-search" type="search" placeholder="Find a place or filename" value="${esc(state.filter)}"></label><label><span class="sr-only">Filter by traveller</span><select id="gallery-contributor"><option value="">All travellers</option>${members.map(m => `<option value="${esc(m.user_id)}" ${state.contributor === m.user_id ? 'selected' : ''}>${esc(m.display_name)}</option>`).join('')}</select></label><label><span class="sr-only">Filter by file type</span><select id="gallery-type"><option value="all">All media</option><option value="image" ${state.type === 'image' ? 'selected' : ''}>Photos</option><option value="video" ${state.type === 'video' ? 'selected' : ''}>Videos</option></select></label><button class="button primary" data-action="upload">${icon('plus')} Upload</button></div><p class="muted" id="gallery-count">${media.length} memories</p><div class="gallery-grid" id="gallery-grid"></div>`;
  filterGallery();
}
function filterGallery() {
  const matches = state.data.media.filter(m => (!state.contributor || m.user_id === state.contributor) && (state.type === 'all' || m.mime_type?.startsWith(state.type + '/')) && `${m.filename} ${m.location || ''} ${authorName(m.author)}`.toLowerCase().includes(state.filter.toLowerCase()));
  $('gallery-count').textContent = `${matches.length} ${matches.length === 1 ? 'memory' : 'memories'}`;
  $('gallery-grid').innerHTML = matches.length ? matches.map(m => `<button type="button" class="gallery-item" data-action="media" data-id="${esc(m.id)}" aria-label="Open ${esc(m.filename)}">${m.mime_type?.startsWith('video/') ? `<div class="video-tile">${icon('photo')}<strong>Video</strong><span>${esc(m.filename)}</span></div>` : mediaMarkup(m)}<span class="gallery-caption"><strong>${esc(m.location || 'A moment from the trip')}</strong><span>${esc(authorName(m.author))}</span></span></button>`).join('') : `<div class="empty-state">${icon('photo')}<h2>${state.data.media.length ? 'No matching memories' : 'Give your photos a home'}</h2><p>${state.data.media.length ? 'Try a different search or filter.' : 'Add a batch of photos and videos, without filling up the feed.'}</p>${btn('upload','Upload photos')}</div>`;
}
function renderTimeline() {
  const days = new Map();
  for (const p of state.data.posts) { const k = dayKey(p.taken_at || p.created_at); if(!days.has(k)) days.set(k,{posts:[],media:[]}); days.get(k).posts.push(p); }
  for (const m of state.data.media) { const k = dayKey(m.taken_at || m.created_at); if(!days.has(k)) days.set(k,{posts:[],media:[]}); days.get(k).media.push(m); }
  $('view').innerHTML = heading('ONE DAY AT A TIME','A trip worth remembering.','Photos and stories, in the order they happened.') + ([...days.keys()].sort().map(k => { const day = days.get(k); return `<section class="timeline-day"><h2>${dateLabel(k)}</h2><p class="muted">${day.media.length} photos & videos · ${day.posts.length} posts</p><div class="timeline-items">${day.posts.map(postCard).join('')}${day.media.length ? `<div class="timeline-strip">${day.media.map(m => `<button class="gallery-item" data-action="media" data-id="${esc(m.id)}" aria-label="Open ${esc(m.filename)}">${m.mime_type?.startsWith('video/') ? '<span class="video-tile">Video</span>' : mediaMarkup(m)}</button>`).join('')}</div>` : ''}</div></section>`; }).join('') || '<div class="empty-state"><h2>Your story starts here.</h2><p>New posts and photos will appear on the day you choose.</p></div>');
}
function renderGroup() {
  const owner = currentMember()?.role === 'owner';
  $('view').innerHTML = `${heading('YOUR PEOPLE','Better, together.','A private space for everyone on the trip.')}<section class="trip-card"><h2>${esc(state.data.trip.name)}</h2><p>${esc(state.data.trip.description)}</p><p class="muted">${[dateLabel(state.data.trip.start_date),dateLabel(state.data.trip.end_date)].filter(Boolean).join(' – ')}</p><span class="badge">${icon('lock')} ${state.store.mode === 'demo' ? 'Sample group · this device only' : 'Private · members only'}</span></section><div class="section-heading"><h2>${state.data.members.length} travellers</h2>${owner ? btn('invite',`${icon('share')} Invite someone`) : ''}</div><section class="members-list">${state.data.members.map(m => `<div class="member-row">${avatar(m.display_name)}<div><strong>${esc(m.display_name)}${m.user_id === state.store.user.id ? ' (you)' : ''}</strong><p class="muted">${m.role === 'owner' ? 'Trip organiser' : 'Traveller'}</p></div>${owner && m.user_id !== state.store.user.id ? `<button class="button ghost" data-action="remove-member" data-id="${esc(m.user_id)}">Remove</button>` : ''}</div>`).join('')}</section>${owner ? `<div class="setup-notice"><h3>Invite links are for your group</h3><p>Anyone with a valid link can join after signing in. Links expire after seven days. You can disable existing links whenever you need.</p>${btn('revoke-invites','Disable existing invite links')}</div>` : ''}<div class="dialog-actions">${btn('create-trip','Create another trip')}${btn('join','Join another trip')}</div>`;
}
function renderAuth() {
  $('context').innerHTML = '';
  $('view').innerHTML = `<div class="auth-layout">${heading('WE WERE HERE','Some memories belong to all of us.','Sign in to your private trips, photos and stories.')}
    <section class="auth-panel">
      <button type="button" class="button google-signin" data-action="google-signin" id="google-signin"><img src="./assets/google-g.png" width="20" height="20" alt=""><span>Continue with Google</span></button>
      <p id="google-auth-error" class="form-error error" role="alert">${esc(state.authError)}</p>
      <div class="divider"><span>or use email</span></div>
      <div class="auth-tabs"><button class="button secondary active" data-action="auth-mode" data-mode="signin">Sign in</button><button class="button ghost" data-action="auth-mode" data-mode="signup">Create account</button></div>
      <form id="auth-form" data-mode="signin"><div id="signup-name" hidden><label class="field">Display name<input name="name" autocomplete="nickname" maxlength="60"></label></div><label class="field">Email<input name="email" type="email" autocomplete="email" required></label><label class="field">Password<input name="password" type="password" autocomplete="current-password" minlength="8" required></label><p class="form-error error" role="alert"></p><button class="button primary" type="submit" id="auth-submit">Sign in</button><p class="muted">Your profile name is visible to your trip members. Your email isn’t shown to them.</p></form>
    </section><button class="button ghost" data-action="preview">Explore a sample trip</button></div>`;
  setAuthBusy(state.authBusy);
}
function setAuthBusy(busy) {
  state.authBusy = busy;
  document.querySelectorAll('#google-signin, #auth-submit, [data-action="auth-mode"], [data-action="preview"]').forEach(el => { el.disabled = busy; });
  $('google-signin')?.setAttribute('aria-busy', String(busy));
}
async function continueWithGoogle() {
  if (state.authBusy || state.store.mode !== 'cloud') return;
  const store = state.store;
  state.authError = '';
  $('google-auth-error').textContent = '';
  setAuthBusy(true);
  let redirecting = false;
  try {
    await store.signInWithGoogle();
    redirecting = true;
    const label = $('google-signin')?.querySelector('span');
    if (label) label.textContent = 'Opening Google…';
  } catch (error) {
    if (store !== state.store) return;
    state.authError = error?.message || 'Google sign-in could not start. Please try again.';
    if ($('google-auth-error')) $('google-auth-error').textContent = state.authError;
  } finally {
    if (!redirecting && store === state.store) setAuthBusy(false);
  }
}
function openModal(title, body, options = {}) {
  if ($('modal').open) closeModal();
  $('modal').innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${title}</h2><button type="button" class="icon-button" data-action="close-modal" aria-label="Close dialog">${icon('close')}</button></div><div class="dialog-body">${body}</div>`;
  $('modal').className = options.wide ? 'wide' : '';
  $('modal').setAttribute('aria-labelledby','dialog-title');
  $('modal').showModal();
}
function closeModal() {
  if (state.busy) return;
  if (state.composer) persistDraft().catch(report);
  $('modal').querySelectorAll('video').forEach(v => v.pause());
  $('modal').close();
  state.composer = null;
  state.modalUrls.forEach(URL.revokeObjectURL);
  state.modalUrls = [];
}
function confirmAction(title, message, label, callback) {
  openModal(title, `<p>${message}</p><div class="dialog-actions"><button class="button secondary" data-action="close-modal">Cancel</button><button class="button danger" id="confirm-action">${label}</button></div>`);
  $('confirm-action').onclick = () => runBusy(async () => { await callback(); state.busy = false; closeModal(); await refreshTrips(); });
}
async function runBusy(fn) {
  if (state.busy) return;
  state.busy = true;
  $('modal').setAttribute('aria-busy','true');
  const controls = [...$('modal').querySelectorAll('button, input, select, textarea')];
  const previous = controls.map(el => el.disabled);
  controls.forEach(el => { el.disabled = true; });
  try { await fn(); } catch (error) { const el = $('modal').querySelector('.form-error'); if(el) el.textContent = error.message; report(error); }
  finally { state.busy = false; $('modal').removeAttribute('aria-busy'); controls.forEach((el,i) => { el.disabled = previous[i]; }); }
}
function openSetup() {
  openModal('Connect your group', `<p>The preview is stored on this device. Shared trips need your Supabase project connected.</p><ol><li>Create a Supabase project.</li><li>Run <a href="https://github.com/Thousands-maker/wewerehere/blob/main/supabase/setup.sql" target="_blank" rel="noopener noreferrer">the setup SQL</a> in its SQL Editor.</li><li>Add the Project URL and publishable key to <code>config.js</code>.</li><li>Set the Authentication Site URL to this website’s address.</li></ol><p class="muted">Use a publishable key or the legacy anon public key. Never use a secret or service_role key in this website.</p><div class="dialog-actions">${isConfigured() ? btn('use-cloud','Open shared trips') : ''}<a class="button primary" href="https://github.com/Thousands-maker/wewerehere#setup" target="_blank" rel="noopener noreferrer">Setup guide</a></div>`);
}
function openCreateTrip() {
  if (!state.store.user) return renderAuth();
  openModal('Where are we going?', `<form id="trip-form"><label class="field">Trip name<input name="name" placeholder="A week in Japan" maxlength="100" required></label><label class="field">A little about the trip<textarea name="description" rows="3" maxlength="1000" placeholder="Good food, wrong turns, shared memories."></textarea></label><div class="form-grid"><label class="field">Start date<input type="date" name="start_date"></label><label class="field">End date<input type="date" name="end_date"></label></div><p class="form-error error" role="alert"></p><div class="dialog-actions"><button class="button primary" type="submit">Create trip</button></div></form>`);
}
function openJoin(token = '') {
  if (!state.store.user) return renderAuth();
  if (state.store.mode === 'demo') return openSetup();
  openModal('Join your people', `<form id="join-form"><p>Paste the private invite link your trip organiser shared with you.</p><label class="field">Invite link<input name="token" value="${esc(token)}" required autocomplete="off"></label><p class="form-error error" role="alert"></p><button class="button primary" type="submit">Join trip</button></form>`);
}
function openAccount() {
  if (!state.store.user) return renderAuth();
  const name = state.store.user.display_name || state.store.user.user_metadata?.display_name || currentMember()?.display_name || 'Traveller';
  openModal('Your account', `<form id="profile-form"><label class="field">Display name<input name="display_name" value="${esc(name)}" required maxlength="60"></label><p class="muted">This is how you appear to your trip members.</p><p class="form-error error" role="alert"></p><button class="button primary" type="submit">Save name</button></form><hr><div class="dialog-actions">${state.store.mode === 'cloud' ? btn('signout','Sign out') : btn('setup','Connect Supabase')}${btn('install','Add to Home Screen')}</div>`);
}
function openTrips() {
  openModal('Your trips', `<div class="trip-list">${state.trips.map(t => `<button class="trip-card" data-action="select-trip" data-id="${esc(t.id)}"><strong>${esc(t.name)}</strong><span class="muted">${dateLabel(t.start_date) || 'Dates to be decided'}</span></button>`).join('')}</div><div class="dialog-actions">${btn('create-trip','Create a trip')}${btn('join','Join a trip')}</div>`);
}
async function openInvite() {
  if (state.store.mode === 'demo') return openSetup();
  openModal('Invite a traveller', `<p>Create a private link for this trip. Anyone with it can join after signing in. The link expires in seven days.</p><button class="button primary" id="make-invite">Create invite link</button><p class="form-error error" role="alert"></p><div id="invite-result"></div>`);
  $('make-invite').onclick = () => runBusy(async () => {
    const token = await state.store.createInvite(state.tripId);
    const link = new URL('./',location.href); link.searchParams.set('invite',token);
    $('invite-result').innerHTML = `<label class="field">Private invite link<input id="invite-link" value="${esc(link.href)}" readonly></label>${btn('copy-invite','Copy link')}<p class="muted">Share it directly with the people on your trip.</p>`;
    $('make-invite').hidden = true;
  });
}
function openComments(id) {
  const post = state.data.posts.find(p => p.id === id);
  if (!post) return;
  openModal('The conversation', `<div class="comment-list" id="dialog-comments">${post.comments.map(c => `<div class="comment">${avatar(authorName(c.author))}<div><strong>${esc(authorName(c.author))}</strong><p>${esc(c.body)}</p></div></div>`).join('') || '<p class="muted">Be the first to say something.</p>'}</div><form id="comment-form" data-id="${esc(id)}"><label class="field">Add a comment<textarea name="body" rows="2" maxlength="2000" required></textarea></label><p class="form-error error" role="alert"></p><button class="button primary" type="submit">Post comment</button></form>`);
}
async function openMedia(id) {
  const store = state.store, tripId = state.tripId;
  if (store.mode === 'cloud' && Date.now() - state.loadedAt >= 240000) await loadTrip();
  if (store !== state.store || tripId !== state.tripId || !store.user || state.loading) return;
  const media = state.data.media.find(m => m.id === id);
  if (!media) return;
  openModal(esc(media.filename), `<div class="lightbox-media">${mediaMarkup(media)}</div><p><strong>${esc(authorName(media.author))}</strong> · ${dateLabel(media.taken_at || media.created_at)}${media.location ? ` · ${esc(media.location)}` : ''}</p><p class="muted">${esc(media.mime_type)}${media.size_bytes ? ` · ${sizeLabel(media.size_bytes)}` : ''}</p><div class="dialog-actions">${btn('download',`${icon('download')} Download original`,`data-id="${esc(id)}"`)}${media.user_id === state.store.user.id ? btn('delete-media',`${icon('trash')} Delete`,`data-id="${esc(id)}"`) : ''}</div>`,{wide:true});
}
async function downloadMedia(id) {
  const media = state.data.media.find(m => m.id === id);
  if (!media) return;
  toast('Preparing the original file…');
  const blob = await state.store.downloadMedia(media);
  const url = typeof blob === 'string' ? blob : URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = media.filename || 'travel-memory'; a.rel = 'noopener'; document.body.append(a); a.click(); a.remove();
  if (typeof blob !== 'string') setTimeout(() => URL.revokeObjectURL(url),60000);
  toast('Download started. On iPhone, check Files → Downloads.');
}

// Drafts include the chosen files and are isolated by mode, account and trip.
let draftDb;
async function draftStore() {
  if (draftDb) return draftDb;
  draftDb = await new Promise((resolve,reject) => { const req = indexedDB.open('wwh-drafts',1); req.onupgradeneeded = () => req.result.createObjectStore('drafts'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
  return draftDb;
}
function draftKey() { return `${state.store.mode}:${state.store.user?.id}:${state.tripId}`; }
async function readDraft(key) { const db = await draftStore(); return new Promise((resolve,reject) => { const r = db.transaction('drafts').objectStore('drafts').get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
async function writeDraft(key, value) { const db = await draftStore(); return new Promise((resolve,reject) => { const tx = db.transaction('drafts','readwrite'); const s = tx.objectStore('drafts'); value ? s.put(value,key) : s.delete(key); tx.oncomplete = resolve; tx.onerror = () => reject(tx.error); }); }
async function persistDraft() {
  const c = state.composer;
  if (!c || c.uploadOnly || !c.key) return;
  const form = $('compose-form');
  if (form) { c.body = form.elements.body.value; c.location = form.elements.location.value; c.taken_at = form.elements.taken_at.value; }
  await writeDraft(c.key, {body:c.body,location:c.location,taken_at:c.taken_at,files:c.files,mediaIds:c.mediaIds});
  if ($('draft-status')) $('draft-status').textContent = 'Draft saved on this device';
}
async function openComposer(uploadOnly = false) {
  if (!state.tripId || !state.store.user) return;
  const key = draftKey();
  let saved;
  if (!uploadOnly) { try { saved = await readDraft(key); } catch { toast('Draft storage is unavailable in this browser.',true); } }
  const c = {key,tripId:state.tripId,uploadOnly,body:saved?.body || '',location:saved?.location || '',taken_at:saved?.taken_at || localTime(),files:saved?.files || [],mediaIds:(saved?.mediaIds || []).filter(id => ownMedia().some(m => m.id === id))};
  openModal(uploadOnly ? 'Add to the shared gallery' : 'Share a moment', `<form id="compose-form">${uploadOnly ? '<p>Photos and videos go into the gallery. They won’t create a feed post.</p>' : `<label class="field">The story<textarea name="body" rows="4" maxlength="5000" placeholder="The coffee. The wrong turn. The view that stopped everyone.">${esc(c.body)}</textarea></label>`}<label class="upload-zone">${icon('plus')}<strong>Choose photos or videos</strong><span>Multiple files · up to ${MAX_FILE_BYTES / 1048576} MB each</span><input id="upload-files" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/heic,image/heif,video/mp4,video/quicktime,video/webm,.heic,.heif,.mov,.m4v" multiple><span class="muted">Files are saved as received from your browser.</span></label><div class="selected-media" id="selected-files"></div><div class="form-grid"><label class="field">Location<input name="location" maxlength="200" placeholder="Where was this?" value="${esc(c.location)}"></label><label class="field">When was this?<input name="taken_at" type="datetime-local" value="${esc(c.taken_at)}" required></label></div><p class="muted">The date you choose applies to these uploads. Photo metadata isn’t read automatically.</p>${uploadOnly ? '' : `<details><summary>Choose from your gallery</summary><p class="muted">Select photos you’ve already uploaded.</p><div class="media-picker">${ownMedia().map(m => `<label class="media-choice"><input type="checkbox" name="existing" value="${esc(m.id)}" ${c.mediaIds.includes(m.id) ? 'checked' : ''}>${m.mime_type?.startsWith('video/') ? '<span class="video-tile">Video</span>' : mediaMarkup(m)}<span>${esc(m.filename)}</span></label>`).join('') || '<p class="muted">Your gallery uploads will appear here.</p>'}</div></details>`}<div class="upload-progress" id="upload-status" aria-live="polite"></div><p class="form-error error" role="alert"></p><p class="muted" id="draft-status">${uploadOnly ? 'Keep this screen open until uploads finish.' : 'Drafts stay on this device until you publish.'}</p><div class="dialog-actions"><button class="button primary" type="submit">${uploadOnly ? 'Upload to gallery' : 'Publish post'}</button>${uploadOnly ? '' : btn('discard-draft','Discard draft')}</div></form>`,{wide:true});
  state.composer = c;
  renderSelectedFiles();
}
function renderSelectedFiles() {
  if (!$('selected-files') || !state.composer) return;
  $('selected-files').innerHTML = state.composer.files.map((f,i) => `<div class="selected-file"><span>${icon('photo')}${esc(f.name)} <small>${sizeLabel(f.size)}</small></span><button class="icon-button" type="button" data-action="remove-file" data-index="${i}" aria-label="Remove ${esc(f.name)}">${icon('close')}</button></div>`).join('');
}
async function publishComposer(form) {
  const c = state.composer;
  if (!c) return;
  const store = state.store, userId = store.user?.id;
  c.body = c.uploadOnly ? '' : form.elements.body.value.trim();
  c.location = form.elements.location.value.trim();
  c.taken_at = form.elements.taken_at.value;
  if (!c.uploadOnly) c.mediaIds = [...form.querySelectorAll('[name="existing"]:checked')].map(el => el.value).concat(c.mediaIds.filter(id => !form.querySelector(`[name="existing"][value="${CSS.escape(id)}"]`)));
  if (!c.uploadOnly && new Set(c.mediaIds).size + c.files.length > 20) throw new Error('A post can contain up to 20 photos or videos. Add larger batches directly to the gallery.');
  if (!c.files.length && (c.uploadOnly || (!c.body && !c.mediaIds.length))) throw new Error(c.uploadOnly ? 'Choose photos or videos first.' : 'Write something or select a photo.');
  const taken_at = new Date(c.taken_at).toISOString();
  if (state.store.mode === 'cloud' && !navigator.onLine) { await persistDraft(); throw new Error('You’re offline. Reconnect before uploading or publishing. Your draft is saved.'); }
  if (c.files.length) {
    const files = [...c.files];
    const result = await store.uploadMedia(c.tripId,files,{taken_at,location:c.location,onProgress:p => { if ($('upload-status')) $('upload-status').textContent = `${p.completed} of ${p.total} files completed · ${p.name || ''}`; }});
    c.mediaIds.push(...result.media.map(m => m.id));
    c.files = remainingUploadFiles(files,result.failures);
    if (store !== state.store || store.user?.id !== userId || state.composer !== c) {
      // An account change may have closed this form while a file was uploading.
      // Save the reduced batch under its original account/trip key, never publish it
      // as the new account and never retry originals that already succeeded.
      if (!c.uploadOnly) await writeDraft(c.key,{body:c.body,location:c.location,taken_at:c.taken_at,files:c.files,mediaIds:c.mediaIds});
      throw new Error('Your account changed. Successful uploads are in the original trip; reopen its draft after signing in again.');
    }
    await persistDraft();
    renderSelectedFiles();
    if (result.failures.length) { await loadTrip(); throw new Error(`${result.media.length} uploaded. ${result.failures.length} failed: ${result.failures.map(f => `${f.name}: ${f.message}`).join('; ')}. Retry to upload the remaining files.`); }
  }
  let draftClearError;
  if (!c.uploadOnly) {
    await store.createPost(c.tripId,{body:c.body,location:c.location,taken_at,mediaIds:[...new Set(c.mediaIds)]});
    // Publishing succeeded. A local cleanup failure must not leave an active
    // Publish button that can create the same post a second time.
    state.composer = null;
    try { await writeDraft(c.key,null); } catch (error) { draftClearError = error; }
  }
  state.composer = null; state.busy = false; closeModal();
  state.tab = c.uploadOnly ? 'gallery' : 'feed';
  await loadTrip();
  toast(draftClearError ? 'Your post is shared. This browser could not clear the old draft; discard it if it reappears.' : c.uploadOnly ? 'Photos added to the gallery.' : 'Your moment is shared.',Boolean(draftClearError));
}

document.addEventListener('click', async event => {
  const el = event.target.closest('[data-action]');
  if (!el || el.disabled || state.busy || state.authBusy) return;
  const a = el.dataset.action, id = el.dataset.id;
  try {
    if (a === 'nav') { state.tab = el.dataset.tab; state.filter = ''; render(); window.scrollTo({top:0,behavior:'smooth'}); }
    else if (a === 'refresh') { await loadTrip(); toast('You’re up to date.'); }
    else if (a === 'new-post') await openComposer(false);
    else if (a === 'upload') await openComposer(true);
    else if (a === 'close-modal') closeModal();
    else if (a === 'setup') openSetup();
    else if (a === 'create-trip') openCreateTrip();
    else if (a === 'trips') openTrips();
    else if (a === 'select-trip') { closeModal(); state.tripId = id; state.filter = ''; state.contributor = ''; state.data = null; await loadTrip(); }
    else if (a === 'join') openJoin();
    else if (a === 'account') openAccount();
    else if (a === 'invite') await openInvite();
    else if (a === 'copy-invite') { const link = $('invite-link'); try { await navigator.clipboard.writeText(link.value); toast('Invite link copied.'); } catch { link.select(); toast('Select and copy the invite link above.'); } }
    else if (a === 'media') await openMedia(id);
    else if (a === 'download') { el.disabled = true; try { await downloadMedia(id); } finally { el.disabled = false; } }
    else if (a === 'comments') openComments(id);
    else if (a === 'like') { el.disabled = true; try { await state.store.toggleLike(id); await loadTrip(); } finally { el.disabled = false; } }
    else if (a === 'delete-post') confirmAction('Delete this post?','This removes the post and its conversation. Photos stay in the shared gallery.','Delete post',() => state.store.deletePost(id));
    else if (a === 'delete-media') confirmAction('Delete this original?','This removes your original file from the shared gallery and every post using it. This cannot be undone.','Delete original',() => state.store.deleteMedia(id));
    else if (a === 'remove-member') confirmAction('Remove this traveller?','They’ll lose access to the trip. Their existing contributions stay with the group. Existing invite links are also disabled.','Remove traveller',() => state.store.removeMember(state.tripId,id));
    else if (a === 'revoke-invites') { if(state.store.mode === 'demo') return openSetup(); confirmAction('Disable existing links?','All current invite links for this trip will stop working. Existing members keep access.','Disable links',() => state.store.revokeInvites(state.tripId)); }
    else if (a === 'remove-file') { state.composer.files.splice(Number(el.dataset.index),1); renderSelectedFiles(); await persistDraft(); }
    else if (a === 'discard-draft') { const key = state.composer.key; state.composer = null; await writeDraft(key,null); closeModal(); toast('Draft discarded. Uploaded gallery photos are kept.'); }
    else if (a === 'signout') { closeModal(); await state.store.signOut(); state.data = null; await refreshTrips(); }
    else if (a === 'preview') { closeModal(); await init('demo'); }
    else if (a === 'use-cloud') { closeModal(); await init('cloud'); }
    else if (a === 'google-signin') await continueWithGoogle();
    else if (a === 'auth-mode') {
      if (state.authBusy) return;
      const signup = el.dataset.mode === 'signup';
      $('auth-form').dataset.mode = el.dataset.mode; $('signup-name').hidden = !signup; $('auth-form').elements.name.required = signup; $('auth-submit').textContent = signup ? 'Create account' : 'Sign in'; $('auth-form').elements.password.autocomplete = signup ? 'new-password' : 'current-password';
      document.querySelectorAll('[data-action="auth-mode"]').forEach(b => b.classList.toggle('active',b === el));
    } else if (a === 'install') openModal('Keep your trip close', '<p><strong>On iPhone:</strong> open this site in Safari, tap Share, then Add to Home Screen. Enable “Open as Web App” if shown, then tap Add.</p><p><strong>On Android:</strong> use the browser menu and choose Install app or Add to Home screen.</p><p class="muted">Open the app while you’re online the first time. Drafts can be saved on this device; uploads require a connection and this screen to remain open.</p>');
  } catch (error) { report(error); }
});

document.addEventListener('submit', async event => {
  const form = event.target;
  event.preventDefault();
  if (state.busy || state.authBusy) return;
  if (form.id === 'auth-form') {
    const store = state.store;
    setAuthBusy(true);
    state.authError = '';
    if ($('google-auth-error')) $('google-auth-error').textContent = '';
    const data = new FormData(form);
    form.querySelector('.form-error').textContent = '';
    try {
      if (form.dataset.mode === 'signup') {
        await state.store.signUp(data.get('email').trim(),data.get('password'),data.get('name').trim());
        if (!state.store.user) { form.querySelector('.form-error').textContent = 'Check your email to confirm your account, then come back and sign in.'; toast('Check your email for the confirmation link.'); }
      } else await state.store.signIn(data.get('email').trim(),data.get('password'));
      if (state.store.user) await refreshTrips();
    } catch (error) { form.querySelector('.form-error').textContent = error.message; }
    finally { if (store === state.store) setAuthBusy(false); }
    return;
  }
  // Read form values before runBusy disables them (disabled fields are omitted by FormData).
  const fields = new FormData(form);
  await runBusy(async () => {
    const err = form.querySelector('.form-error'); if(err) err.textContent = '';
    if (form.id === 'trip-form') {
      if (fields.get('start_date') && fields.get('end_date') && fields.get('end_date') < fields.get('start_date')) throw new Error('The end date must be on or after the start date.');
      const trip = await state.store.createTrip({name:fields.get('name').trim(),description:fields.get('description').trim(),start_date:fields.get('start_date') || null,end_date:fields.get('end_date') || null});
      state.tripId = typeof trip === 'string' ? trip : trip.id; state.busy = false; closeModal(); await refreshTrips(); toast('Your trip is ready.');
    } else if (form.id === 'join-form') {
      let token = fields.get('token').trim(); try { const url = new URL(token); token = url.searchParams.get('invite') || token; } catch { /* token-only input */ }
      const trip = await state.store.joinTrip(token); state.tripId = typeof trip === 'string' ? trip : trip.id; state.busy = false; closeModal(); await refreshTrips(); toast('You’ve joined the trip.');
    } else if (form.id === 'profile-form') { await state.store.updateProfile(fields.get('display_name').trim()); state.busy = false; closeModal(); await refreshTrips(); toast('Name updated.'); }
    else if (form.id === 'comment-form') { const id = form.dataset.id; await state.store.addComment(id,fields.get('body').trim()); await loadTrip(); state.busy = false; openComments(id); }
    else if (form.id === 'compose-form') await publishComposer(form);
  });
});

document.addEventListener('change', async event => {
  const el = event.target;
  try {
    if (el.id === 'trip-select') { state.tripId = el.value; state.contributor = ''; state.data = null; await loadTrip(); }
    else if (el.id === 'gallery-contributor') { state.contributor = el.value; filterGallery(); }
    else if (el.id === 'gallery-type') { state.type = el.value; filterGallery(); }
    else if (el.id === 'upload-files') { state.composer.files.push(...el.files); el.value = ''; renderSelectedFiles(); await persistDraft(); }
    else if (el.name === 'existing' && state.composer) {
      const form = $('compose-form');
      const newlyUploaded = state.composer.mediaIds.filter(id => !form.querySelector(`[name="existing"][value="${CSS.escape(id)}"]`));
      state.composer.mediaIds = [...new Set([...form.querySelectorAll('[name="existing"]:checked')].map(e => e.value).concat(newlyUploaded))];
      await persistDraft();
    }
  } catch (error) { report(error); }
});
let draftTimer;
document.addEventListener('input', event => {
  if (event.target.id === 'gallery-search') { state.filter = event.target.value; filterGallery(); }
  if (event.target.closest('#compose-form') && state.composer && !state.composer.uploadOnly) { clearTimeout(draftTimer); draftTimer = setTimeout(() => persistDraft().catch(report),400); }
});
$('modal').addEventListener('cancel', event => { event.preventDefault(); closeModal(); });
window.addEventListener('online', () => { updateShell(); toast('You’re back online. Refresh to see the latest memories.'); });
window.addEventListener('offline', updateShell);
function canRefreshSignedMedia() {
  return state.store?.mode === 'cloud' && state.store.user && state.tripId && state.data
    && document.visibilityState === 'visible' && !state.busy && !state.loading && !$('modal').open;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') persistDraft().catch(() => {});
  else if (canRefreshSignedMedia() && Date.now() - state.loadedAt >= 240000) loadTrip().catch(report);
});
// Preview URLs last five minutes. Refresh before expiry while people are browsing;
// preserve open dialogs, file selections and in-progress uploads.
setInterval(() => { if (canRefreshSignedMedia()) loadTrip().catch(report); },240000);
window.addEventListener('beforeunload', event => { if(state.busy) { event.preventDefault(); event.returnValue = ''; } });

// Handle cancelled sign-ins without leaving provider error details in the URL.
const authReturnError = readAuthReturnError(location.href);
if (authReturnError) {
  state.authError = authReturnError.message;
  history.replaceState({}, '', authReturnError.cleanUrl);
}
window.addEventListener('pageshow', event => {
  if (event.persisted && !state.store?.user) {
    setAuthBusy(false);
    const label = $('google-signin')?.querySelector('span');
    if (label) label.textContent = 'Continue with Google';
  }
});

const incoming = new URL(location.href).searchParams.get('invite');
if (incoming) sessionStorage.setItem('wwh-pending-invite',incoming);
init(new URL(location.href).searchParams.get('preview') === '1' ? 'demo' : 'auto').then(() => {
  if (incoming) { const clean = new URL(location.href); clean.searchParams.delete('invite'); history.replaceState({},'',clean); }
}).catch(error => {
  report(error);
  $('view').innerHTML = `<div class="empty-state"><h1>Let’s get connected.</h1><p>${esc(error.message)}</p>${btn('setup','Setup guide')}${btn('preview','Explore the preview')}</div>`;
});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(error => console.info('Offline shell unavailable:',error.message));
