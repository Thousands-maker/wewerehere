import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './config.js';

export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const BUCKET = 'wwh-media';
const SDK = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
const DEMO_DB = 'wewerehere-preview-v1';
const PAGE_SIZE = 500;
const ROW_LIMIT = 10000;
const TYPES = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/gif': 'gif', 'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif',
  'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v'
};
const EXT_TYPES = Object.fromEntries(Object.entries(TYPES).map(([mime, ext]) => [ext, mime]));
EXT_TYPES.jpeg = 'image/jpeg';

const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();
const copy = value => structuredClone(value);
const errorOf = value => value instanceof Error ? value : new Error(value?.message || 'Something went wrong. Please try again.');
function unwrap(result) { if (result.error) throw errorOf(result.error); return result.data; }
function textValue(value, maximum, label, required = false) {
  const text = String(value ?? '').trim();
  if (required && !text) throw new Error(`${label} is required.`);
  if (text.length > maximum) throw new Error(`${label} must be ${maximum} characters or fewer.`);
  return text;
}
function dateValue(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error('Choose a valid photo or post date.');
  return date.toISOString();
}
function tripValues(input) {
  const result = {
    name: textValue(input.name, 100, 'Trip name', true),
    description: textValue(input.description, 2000, 'Description'),
    start_date: input.start_date || null, end_date: input.end_date || null
  };
  for (const key of ['start_date', 'end_date']) {
    if (result[key] && (!/^\d{4}-\d{2}-\d{2}$/.test(result[key]) || Number.isNaN(Date.parse(result[key])))) {
      throw new Error('Choose valid travel dates.');
    }
  }
  if (result.start_date && result.end_date && result.end_date < result.start_date) throw new Error('The end date must be on or after the start date.');
  return result;
}

export function validatePublicConfig(url, key) {
  url = String(url || '').trim(); key = String(key || '').trim();
  if (!url && !key) return false;
  if (!url || !key) throw new Error('Add both the Supabase project URL and publishable key in config.js.');
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error('The Supabase project URL is invalid.'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash || !['', '/'].includes(parsed.pathname)) {
    throw new Error('Use the HTTPS Supabase project URL without a path or query.');
  }
  if (key.startsWith('sb_secret_')) throw new Error('A secret key must never be used in this app. Replace it with the publishable key.');
  if (key.startsWith('sb_publishable_') && key.length > 20) return true;
  try {
    const encoded = key.split('.')[1];
    const payload = JSON.parse(atob(encoded.replace(/-/g, '+').replace(/_/g, '/')));
    if (payload.role === 'anon') return true;
  } catch { /* Invalid or non-public legacy JWT. */ }
  throw new Error('Use a publishable key or legacy anon public key, never a service_role key.');
}
export function isConfigured() {
  if (!SUPABASE_URL.trim() || !SUPABASE_PUBLISHABLE_KEY.trim()) return false;
  return validatePublicConfig(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
}

// Check the public provider settings before leaving the app. The SDK builds its
// OAuth URL locally, so it cannot report a disabled provider before redirecting.
export async function beginGoogleSignIn(client, { href = globalThis.location?.href, request = globalThis.fetch } = {}) {
  let redirectTo;
  try {
    const current = new URL(href);
    if (!['https:', 'http:'].includes(current.protocol)) throw new Error('Unsupported origin.');
    redirectTo = new URL('./', current).href;
  } catch { throw new Error('Reload this page before starting Google sign-in.'); }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  let settings;
  try {
    const response = await request(`${SUPABASE_URL.trim().replace(/\/$/, '')}/auth/v1/settings`, {
      headers: { apikey: SUPABASE_PUBLISHABLE_KEY.trim() },
      cache: 'no-store', credentials: 'omit', signal: controller.signal
    });
    if (!response.ok) throw new Error('Provider settings unavailable.');
    settings = await response.json();
    if (typeof settings?.external?.google !== 'boolean') throw new Error('Provider settings incomplete.');
  } catch {
    throw new Error('Unable to check Google sign-in. Check your connection and try again.');
  } finally { clearTimeout(timeout); }

  if (!settings.external.google) throw new Error('Google sign-in isn’t available yet. You can still use email.');
  try {
    return unwrap(await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, queryParams: { prompt: 'select_account' } }
    }));
  } catch { throw new Error('Google sign-in could not start. Please try again.'); }
}

// Return safe display text, never the provider's raw error description. Keep
// successful callbacks intact for the SDK, including codes and session tokens.
export function readAuthReturnError(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  const fields = ['error', 'error_code', 'error_description'];
  const query = new URLSearchParams(url.search);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const queryError = fields.some(key => query.has(key));
  const fragmentError = fields.some(key => fragment.has(key));
  if (!queryError && !fragmentError) return null;

  const codes = [query, fragment].flatMap(params => ['error', 'error_code'].flatMap(key => params.getAll(key))).map(code => code.toLowerCase());
  const cancelled = codes.some(code => ['access_denied', 'user_cancelled', 'user_canceled', 'cancelled', 'canceled'].includes(code));
  const removeErrors = raw => raw.split('&').filter(part => !fields.includes(new URLSearchParams(part).keys().next().value)).join('&');
  if (queryError) url.search = removeErrors(url.search.slice(1));
  if (fragmentError) url.hash = removeErrors(url.hash.slice(1));
  return {
    message: cancelled ? 'Google sign-in was cancelled. You can try again or use email.' : 'Sign-in could not be completed. Please try again.',
    cleanUrl: url.href
  };
}

export function validateMediaFile(file) {
  if (!file || !Number.isFinite(file.size) || file.size <= 0) throw new Error('This file is empty or cannot be read.');
  if (file.size > MAX_FILE_BYTES) throw new Error('Each file must be 50 MB or smaller.');
  const extension = String(file.name || '').toLowerCase().split('.').pop();
  const mime = String(file.type || EXT_TYPES[extension] || '').toLowerCase();
  if (!Object.hasOwn(TYPES, mime)) throw new Error('Choose a supported photo or video: JPG, PNG, WebP, GIF, AVIF, HEIC, HEIF, MP4, MOV, WebM or M4V.');
  if (String(file.name || '').length > 255) throw new Error('Please shorten this filename to 255 characters or fewer.');
  return { mime, extension: TYPES[mime] };
}

// An upload batch can contain identical filenames. Retry the original indexes,
// rather than matching names, so a successful file is never uploaded twice.
export function remainingUploadFiles(files, failures) {
  const indexes = new Set(failures.map(failure => failure.index));
  return Array.from(files).filter((file, index) => indexes.has(index));
}

function seedDemo() {
  const tripId = 'demo-japan';
  const profiles = [{ id: 'demo-user', display_name: 'You' }, { id: 'demo-sam', display_name: 'Sam' }, { id: 'demo-alex', display_name: 'Alex' }];
  const pictures = [
    ['photo-1540959733332-eab4deabeeaf', 'Tokyo at night', 'Tokyo', 'demo-sam'],
    ['photo-1493976040374-85c8e12f0c0e', 'A quiet corner', 'Kyoto', 'demo-alex'],
    ['photo-1528360983277-13d401cdc186', 'Red temple gates', 'Kyoto', 'demo-user'],
    ['photo-1519608487953-e999c86e7455', 'After dark', 'Tokyo', 'demo-sam'],
    ['photo-1542051841857-5f90071e7989', 'City wanderings', 'Tokyo', 'demo-user'],
    ['photo-1528360983277-13d401cdc186', 'The scenic route', 'Kyoto', 'demo-alex'],
    ['photo-1542051841857-5f90071e7989', 'Little discoveries', 'Japan', 'demo-user'],
    ['photo-1533050487297-09b450131914', 'One more stop', 'Tokyo', 'demo-alex']
  ];
  const media = pictures.map(([photo, title, location, author], index) => ({
    id: `demo-media-${index}`, trip_id: tripId, user_id: author,
    storage_path: null, filename: `${title.toLowerCase().replaceAll(' ', '-')}.jpg`,
    mime_type: 'image/jpeg', size_bytes: 0, taken_at: `2026-05-${String(16 + Math.floor(index / 2)).padStart(2, '0')}T08:00:00Z`,
    location, created_at: `2026-05-${String(16 + Math.floor(index / 2)).padStart(2, '0')}T09:00:00Z`,
    sample_url: `https://images.unsplash.com/${photo}?auto=format&fit=crop&w=1400&q=85`, sample: true
  }));
  return {
    version: 1, profiles,
    trips: [{ id: tripId, name: 'A week in Japan', description: 'Small detours. Good company. A shared camera roll.', start_date: '2026-05-16', end_date: '2026-05-23', created_by: 'demo-user', created_at: '2026-05-16T00:00:00Z' }],
    members: profiles.map(p => ({ trip_id: tripId, user_id: p.id, role: p.id === 'demo-user' ? 'owner' : 'member', joined_at: '2026-05-16T00:00:00Z' })),
    media,
    posts: [
      { id: 'demo-post-1', trip_id: tripId, user_id: 'demo-sam', body: 'Took the long way back. Found a whole new favourite street.', location: 'Tokyo', taken_at: '2026-05-19T12:00:00Z', created_at: '2026-05-19T13:00:00Z' },
      { id: 'demo-post-2', trip_id: tripId, user_id: 'demo-alex', body: 'A slower morning, a quiet lane, and absolutely no rush.', location: 'Kyoto', taken_at: '2026-05-18T07:00:00Z', created_at: '2026-05-18T08:00:00Z' },
      { id: 'demo-post-3', trip_id: tripId, user_id: 'demo-user', body: 'The best part of this trip? Everyone seeing the same place a little differently.', location: 'Kyoto', taken_at: '2026-05-17T08:00:00Z', created_at: '2026-05-17T09:00:00Z' }
    ],
    post_media: [{ post_id: 'demo-post-1', media_id: 'demo-media-0', position: 0 }, { post_id: 'demo-post-1', media_id: 'demo-media-3', position: 1 }, { post_id: 'demo-post-2', media_id: 'demo-media-1', position: 0 }, { post_id: 'demo-post-3', media_id: 'demo-media-2', position: 0 }],
    likes: [{ post_id: 'demo-post-1', user_id: 'demo-alex', created_at: now() }, { post_id: 'demo-post-1', user_id: 'demo-user', created_at: now() }, { post_id: 'demo-post-2', user_id: 'demo-sam', created_at: now() }],
    comments: [{ id: 'demo-comment-1', post_id: 'demo-post-1', user_id: 'demo-alex', body: 'Worth every extra step.', created_at: '2026-05-19T14:00:00Z' }]
  };
}

function openDemoDB() {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) return reject(new Error('This browser cannot save the preview. Open the site in Safari or Chrome.'));
    const request = indexedDB.open(DEMO_DB, 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('state'); request.result.createObjectStore('blobs'); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Browser storage is unavailable. Open the site in a full browser.'));
    request.onblocked = () => reject(new Error('Close other preview tabs and reload to finish opening local storage.'));
  });
}
function readIDB(db, store, key) {
  return new Promise((resolve, reject) => {
    const request = db.transaction(store).objectStore(store).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(errorOf(request.error));
  });
}
function writeIDB(db, state, blobs = [], deleted = []) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['state', 'blobs'], 'readwrite');
    tx.objectStore('state').put(state, 'app');
    for (const { id, blob } of blobs) tx.objectStore('blobs').put(blob, id);
    for (const id of deleted) tx.objectStore('blobs').delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(new Error('Unable to save. Your device may be out of storage.'));
    tx.onabort = () => reject(new Error('The save was interrupted. Please try again.'));
  });
}
function enrich(trip, members, posts, media, links, likes, comments, profiles) {
  const byAuthor = new Map(profiles.map(p => [p.id, p]));
  const author = id => byAuthor.get(id) || { id, display_name: 'Traveller' };
  const enrichedMedia = media.map(m => ({ ...m, author: author(m.user_id) }));
  const mediaById = new Map(enrichedMedia.map(m => [m.id, m]));
  return {
    trip,
    members: members.map(m => ({ ...m, display_name: author(m.user_id).display_name })),
    media: enrichedMedia,
    posts: posts.map(p => ({ ...p, author: author(p.user_id),
      media: links.filter(x => x.post_id === p.id).sort((a,b) => a.position - b.position).map(x => mediaById.get(x.media_id)).filter(Boolean),
      likes: likes.filter(x => x.post_id === p.id).map(x => x.user_id),
      comments: comments.filter(x => x.post_id === p.id).sort((a,b) => a.created_at.localeCompare(b.created_at)).map(c => ({ ...c, author: author(c.user_id) }))
    }))
  };
}

function createDemoStore() {
  let db, state, mutation = Promise.resolve();
  const listeners = new Set(); const objectURLs = new Map();
  const store = { mode: 'demo', user: null };
  const emit = () => listeners.forEach(fn => fn(store.user, store.user ? 'SIGNED_IN' : 'SIGNED_OUT'));
  const requireUser = () => { if (!store.user) throw new Error('Open the preview again to continue.'); return store.user.id; };
  const requireMember = (tripId, owner = false) => {
    const m = state.members.find(x => x.trip_id === tripId && x.user_id === requireUser());
    if (!m || (owner && m.role !== 'owner')) throw new Error('This action is only available to the trip owner.');
  };
  const fresh = async () => { state = await readIDB(db, 'state', 'app'); return state; };
  function change(fn, blobs = [], deleted = []) {
    const task = mutation.then(async () => { await fresh(); const result = await fn(); await writeIDB(db, state, blobs, deleted); return copy(result); });
    mutation = task.catch(() => {}); return task;
  }
  Object.assign(store, {
    async init() {
      db = await openDemoDB(); state = await readIDB(db, 'state', 'app');
      if (!state) { state = seedDemo(); await writeIDB(db, state); }
      // Repair only discontinued demo image URLs. User uploads and posts are untouched.
      const replacements = new Map([
        ['photo-1480796927426-f609979314bd','photo-1528360983277-13d401cdc186'],
        ['photo-1522623349500-de66a2d9281e','photo-1542051841857-5f90071e7989']
      ]);
      let repaired = false;
      for (const media of state.media) {
        if (!media.sample || !media.sample_url) continue;
        for (const [oldId,newId] of replacements) {
          if (media.sample_url.includes(oldId)) { media.sample_url = media.sample_url.replace(oldId,newId); repaired = true; }
        }
      }
      if (repaired) await writeIDB(db,state);
      const profile = state.profiles.find(p => p.id === 'demo-user');
      store.user = { id: profile.id, display_name: profile.display_name, user_metadata: { display_name: profile.display_name } };
      return store;
    },
    async signUp() { throw new Error('Accounts become available after Supabase is connected. This is a local preview.'); },
    async signIn() { throw new Error('Accounts become available after Supabase is connected. This is a local preview.'); },
    async signOut() { store.user = null; emit(); },
    onAuthChange(callback) { listeners.add(callback); return () => listeners.delete(callback); },
    async getTrips() { await fresh(); return copy(state.trips.filter(t => state.members.some(m => m.trip_id === t.id && m.user_id === requireUser())).sort((a,b) => b.created_at.localeCompare(a.created_at))); },
    async createTrip(input) {
      const values = tripValues(input);
      return change(() => {
        const trip = { ...values, id: uid(), created_by: requireUser(), created_at: now() };
        state.trips.push(trip); state.members.push({ trip_id: trip.id, user_id: store.user.id, role: 'owner', joined_at: now() });
        return trip;
      });
    },
    async joinTrip() { throw new Error('Invitations need the shared backend. The preview only saves on this browser.'); },
    async getTripData(tripId) {
      await fresh(); requireMember(tripId);
      const media = await Promise.all(state.media.filter(m => m.trip_id === tripId).map(async m => {
        let url = m.sample_url;
        if (!url) {
          if (!objectURLs.has(m.id)) { const blob = await readIDB(db, 'blobs', m.id); if (blob) objectURLs.set(m.id, URL.createObjectURL(blob)); }
          url = objectURLs.get(m.id) || '';
        }
        return { ...m, url };
      }));
      return enrich(copy(state.trips.find(t => t.id === tripId)), copy(state.members.filter(m => m.trip_id === tripId)), copy(state.posts.filter(p => p.trip_id === tripId).sort((a,b) => b.created_at.localeCompare(a.created_at))), media.sort((a,b) => b.created_at.localeCompare(a.created_at)), copy(state.post_media), copy(state.likes), copy(state.comments), copy(state.profiles));
    },
    async uploadMedia(tripId, files, options = {}) {
      const uploaded = [], failures = [], all = Array.from(files);
      for (let index = 0; index < all.length; index++) {
        const file = all[index]; let status = 'uploaded';
        try {
          const { mime } = validateMediaFile(file);
          const row = { id: uid(), trip_id: tripId, user_id: requireUser(), storage_path: null, filename: file.name, mime_type: mime, size_bytes: file.size, taken_at: dateValue(options.taken_at) || now(), location: textValue(options.location, 200, 'Location'), created_at: now() };
          await change(() => { requireMember(tripId); state.media.push(row); return row; }, [{ id: row.id, blob: file }]);
          objectURLs.set(row.id, URL.createObjectURL(file)); uploaded.push({ ...row, url: objectURLs.get(row.id) });
        } catch (error) { status = 'failed'; failures.push({ index, name: file.name, message: errorOf(error).message }); }
        options.onProgress?.({ completed: index + 1, total: all.length, name: file.name, status });
      }
      return { media: uploaded, failures };
    },
    async createPost(tripId, input) {
      const body = textValue(input.body, 5000, 'Post'); const mediaIds = [...new Set(input.mediaIds || [])];
      if (!body && !mediaIds.length) throw new Error('Write something or add a photo.');
      if (mediaIds.length > 20) throw new Error('Attach up to 20 photos or videos to one post.');
      return change(() => {
        requireMember(tripId);
        if (mediaIds.some(id => !state.media.some(m => m.id === id && m.trip_id === tripId && m.user_id === store.user.id))) throw new Error('Only your own photos from this trip can be attached.');
        const p = { id: uid(), trip_id: tripId, user_id: requireUser(), body, location: textValue(input.location, 200, 'Location'), taken_at: dateValue(input.taken_at) || now(), created_at: now() };
        state.posts.push(p); mediaIds.forEach((media_id, position) => state.post_media.push({ post_id: p.id, media_id, position })); return p;
      });
    },
    async toggleLike(postId) { return change(() => {
      const p = state.posts.find(x => x.id === postId); if (!p) throw new Error('Post not found.'); requireMember(p.trip_id);
      const index = state.likes.findIndex(x => x.post_id === postId && x.user_id === store.user.id);
      if (index >= 0) state.likes.splice(index, 1); else state.likes.push({ post_id: postId, user_id: store.user.id, created_at: now() });
      return index < 0;
    }); },
    async addComment(postId, value) { const body = textValue(value, 2000, 'Comment', true); return change(() => {
      const p = state.posts.find(x => x.id === postId); if (!p) throw new Error('Post not found.'); requireMember(p.trip_id);
      const comment = { id: uid(), post_id: postId, user_id: requireUser(), body, created_at: now() }; state.comments.push(comment); return comment;
    }); },
    async deletePost(postId) { return change(() => {
      const p = state.posts.find(x => x.id === postId); if (!p) return null;
      if (p.user_id !== requireUser()) throw new Error('You can only delete your own posts.');
      state.posts = state.posts.filter(x => x.id !== postId); state.post_media = state.post_media.filter(x => x.post_id !== postId); state.comments = state.comments.filter(x => x.post_id !== postId); state.likes = state.likes.filter(x => x.post_id !== postId); return null;
    }); },
    async deleteMedia(mediaId) { await change(() => {
      const m = state.media.find(x => x.id === mediaId); if (!m) return null;
      if (m.user_id !== requireUser()) throw new Error('You can only delete your own media.');
      state.media = state.media.filter(x => x.id !== mediaId); state.post_media = state.post_media.filter(x => x.media_id !== mediaId); return null;
    }, [], [mediaId]); if (objectURLs.has(mediaId)) { URL.revokeObjectURL(objectURLs.get(mediaId)); objectURLs.delete(mediaId); } },
    async createInvite() { throw new Error('Sharing invite links needs Supabase. Preview data stays in this browser.'); },
    async revokeInvites() { throw new Error('There are no shared invitation links in the preview.'); },
    async removeMember(tripId, userId) { return change(() => { requireMember(tripId, true); if (userId === requireUser()) throw new Error('The owner cannot be removed.'); state.members = state.members.filter(m => !(m.trip_id === tripId && m.user_id === userId)); return null; }); },
    async updateProfile(value) { const display_name = textValue(value, 60, 'Display name', true); await change(() => { state.profiles.find(p => p.id === requireUser()).display_name = display_name; return null; }); store.user.display_name = display_name; store.user.user_metadata.display_name = display_name; },
    async downloadMedia(media) {
      await fresh(); requireMember(media.trip_id);
      const record = state.media.find(m => m.id === media.id); if (!record) throw new Error('Photo not found.');
      if (record.sample_url) { const response = await fetch(record.sample_url); if (!response.ok) throw new Error('The sample image could not be downloaded.'); return response.blob(); }
      const blob = await readIDB(db, 'blobs', media.id); if (!blob) throw new Error('This original is no longer on this device.'); return blob;
    },
    dispose() { listeners.clear(); objectURLs.forEach(url => URL.revokeObjectURL(url)); objectURLs.clear(); db?.close(); }
  });
  return store;
}

async function allRows(factory) {
  const rows = [];
  for (let offset = 0; offset <= ROW_LIMIT; offset += PAGE_SIZE) {
    const batch = unwrap(await factory().range(offset, offset + PAGE_SIZE - 1)) || [];
    if (rows.length + batch.length > ROW_LIMIT) throw new Error('This trip is larger than this version can display (10,000 records in one section). No data was changed.');
    rows.push(...batch); if (batch.length < PAGE_SIZE) return rows;
  }
  return rows;
}
async function rowsIn(client, table, column, ids, order = 'created_at') {
  const all = [];
  for (let i = 0; i < ids.length; i += 100) all.push(...await allRows(() => {
    let query = client.from(table).select('*').in(column, ids.slice(i, i + 100)).order(order);
    if (table === 'wwh_post_media') query = query.order('post_id').order('media_id');
    else if (table === 'wwh_likes') query = query.order('post_id').order('user_id');
    else if (order !== 'id') query = query.order('id');
    return query;
  }));
  return all;
}
function createCloudStore() {
  let client, subscription, authVersion = 0, disposed = false; const listeners = new Set(); const store = { mode: 'cloud', user: null };
  const userId = () => { if (!store.user) throw new Error('Sign in to continue.'); return store.user.id; };
  async function profileUser(authUser) {
    const version = ++authVersion;
    if (!authUser) { store.user = null; return null; }
    const { data } = await client.from('wwh_profiles').select('display_name').eq('id', authUser.id).maybeSingle();
    if (disposed || version !== authVersion) return store.user;
    store.user = { ...authUser, display_name: data?.display_name || authUser.user_metadata?.display_name || 'Traveller' }; return store.user;
  }
  async function signMedia(rows) {
    const enriched = [];
    for (let i = 0; i < rows.length; i += 100) {
      const batch = rows.slice(i, i + 100);
      const signed = unwrap(await client.storage.from(BUCKET).createSignedUrls(batch.map(m => m.storage_path), 300));
      const byPath = new Map(signed.map(s => [s.path, s]));
      enriched.push(...batch.map(m => ({ ...m, url: byPath.get(m.storage_path)?.signedUrl || '', url_error: byPath.get(m.storage_path)?.error || null })));
    }
    return enriched;
  }
  Object.assign(store, {
    async init() {
      if (!isConfigured()) throw new Error('Connect Supabase in config.js first.');
      let createClient;
      try { ({ createClient } = await import(SDK)); } catch { throw new Error('Unable to load the account connection. Check your internet connection and reload.'); }
      client = createClient(SUPABASE_URL.trim(), SUPABASE_PUBLISHABLE_KEY.trim(), { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'wwh-auth-v1' } });
      subscription = client.auth.onAuthStateChange((event, session) => {
        // Supabase warns against awaiting its APIs inside the auth callback.
        setTimeout(async () => {
          if (disposed) return;
          try { await profileUser(session?.user || null); listeners.forEach(fn => fn(store.user, event)); }
          catch { /* The next explicit request reports connection errors. */ }
        }, 0);
      }).data.subscription;
      const result = unwrap(await client.auth.getSession()); await profileUser(result.session?.user || null); return store;
    },
    async signUp(email, password, name) {
      const display_name = textValue(name, 60, 'Display name', true);
      const redirect = new URL('./', location.href).href;
      const result = unwrap(await client.auth.signUp({ email: email.trim(), password, options: { data: { display_name }, emailRedirectTo: redirect } }));
      if (result.session) await profileUser(result.user);
      return { user: result.user, needsConfirmation: !result.session };
    },
    async signIn(email, password) { const result = unwrap(await client.auth.signInWithPassword({ email: email.trim(), password })); await profileUser(result.user); return store.user; },
    async signInWithGoogle() { return beginGoogleSignIn(client); },
    async signOut() { unwrap(await client.auth.signOut({ scope: 'local' })); store.user = null; },
    onAuthChange(callback) { listeners.add(callback); return () => listeners.delete(callback); },
    async getTrips() { userId(); return allRows(() => client.from('wwh_trips').select('*').order('created_at', { ascending: false }).order('id')); },
    async createTrip(input) {
      userId(); const v = tripValues(input);
      const id = unwrap(await client.rpc('wwh_create_trip', { p_name: v.name, p_description: v.description, p_start_date: v.start_date, p_end_date: v.end_date }));
      return { ...v, id, created_by: userId(), created_at: now() };
    },
    async joinTrip(token) { userId(); return unwrap(await client.rpc('wwh_join_trip', { p_token: String(token).trim() })); },
    async getTripData(tripId) {
      userId();
      const results = await Promise.all([
        client.from('wwh_trips').select('*').eq('id', tripId).single(),
        allRows(() => client.from('wwh_members').select('*').eq('trip_id', tripId).order('joined_at').order('user_id')),
        allRows(() => client.from('wwh_posts').select('*').eq('trip_id', tripId).order('created_at', { ascending: false }).order('id')),
        allRows(() => client.from('wwh_media').select('*').eq('trip_id', tripId).order('created_at', { ascending: false }).order('id'))
      ]);
      const [tripResult, members, posts, rawMedia] = results; const trip = unwrap(tripResult);
      const ids = posts.map(p => p.id);
      const [links, likes, comments, media] = await Promise.all([
        rowsIn(client, 'wwh_post_media', 'post_id', ids, 'position'),
        rowsIn(client, 'wwh_likes', 'post_id', ids), rowsIn(client, 'wwh_comments', 'post_id', ids), signMedia(rawMedia)
      ]);
      const authors = [...new Set([...members.map(m => m.user_id), ...posts.map(p => p.user_id), ...media.map(m => m.user_id), ...comments.map(c => c.user_id)])];
      const profiles = await rowsIn(client, 'wwh_profiles', 'id', authors, 'id');
      return enrich(trip, members, posts, media, links, likes, comments, profiles);
    },
    async uploadMedia(tripId, files, options = {}) {
      const uploader = userId(), all = Array.from(files), uploaded = [], failures = [];
      for (let index = 0; index < all.length; index++) {
        const file = all[index]; let status = 'uploaded';
        try {
          const { mime, extension } = validateMediaFile(file), id = uid();
          const storage_path = `${tripId}/${uploader}/${id}.${extension}`;
          const row = { id, trip_id: tripId, user_id: uploader, storage_path, filename: file.name, mime_type: mime, size_bytes: file.size, taken_at: dateValue(options.taken_at) || now(), location: textValue(options.location, 200, 'Location') };
          const upload = await client.storage.from(BUCKET).upload(storage_path, file, { contentType: mime, upsert: false, cacheControl: '3600' });
          if (upload.error) {
            // The request could have reached storage even if the response was lost.
            // This UUID belongs only to this attempt, so cleanup cannot touch another file.
            const cleanup = await client.storage.from(BUCKET).remove([storage_path]);
            throw new Error(errorOf(upload.error).message + (cleanup.error ? ' An incomplete upload may remain in storage.' : ''));
          }
          let result = await client.from('wwh_media').insert(row).select('*').single();
          if (result.error) {
            // A timed-out insert may already have committed. Never remove its original
            // until a successful read confirms there is no matching gallery record.
            const recovered = await client.from('wwh_media').select('*').eq('id', id).maybeSingle();
            if (recovered.data) result = recovered;
            else if (recovered.error) throw new Error('The upload status could not be confirmed. Refresh the gallery before retrying this file.');
            else {
              const cleanup = await client.storage.from(BUCKET).remove([storage_path]);
              const suffix = cleanup.error ? ' The uploaded file could not be cleaned up; ask the project administrator to remove the orphan in storage.' : '';
              throw new Error(errorOf(result.error).message + suffix);
            }
          }
          // The upload is successful even if obtaining its preview URL fails.
          // Keep it in the successful list so retrying failed files cannot duplicate it.
          try { uploaded.push(...await signMedia([result.data])); }
          catch (error) { uploaded.push({ ...result.data, url: '', url_error: errorOf(error).message }); }
        } catch (error) { status = 'failed'; failures.push({ index, name: file.name, message: errorOf(error).message }); }
        options.onProgress?.({ completed: index + 1, total: all.length, name: file.name, status });
      }
      return { media: uploaded, failures };
    },
    async createPost(tripId, input) {
      userId(); const body = textValue(input.body, 5000, 'Post'), mediaIds = [...new Set(input.mediaIds || [])];
      if (!body && !mediaIds.length) throw new Error('Write something or add a photo.');
      if (mediaIds.length > 20) throw new Error('Attach up to 20 photos or videos to one post.');
      const location = textValue(input.location, 200, 'Location'), taken_at = dateValue(input.taken_at) || now();
      const id = unwrap(await client.rpc('wwh_publish_post', { p_trip_id: tripId, p_body: body, p_location: location, p_taken_at: taken_at, p_media_ids: mediaIds }));
      return { id, trip_id: tripId, user_id: userId(), body, location, taken_at, created_at: now() };
    },
    async toggleLike(postId) {
      const currentUser = userId();
      const existing = unwrap(await client.from('wwh_likes').select('post_id').eq('post_id', postId).eq('user_id', currentUser).maybeSingle());
      if (existing) unwrap(await client.from('wwh_likes').delete().eq('post_id', postId).eq('user_id', currentUser));
      else unwrap(await client.from('wwh_likes').upsert({ post_id: postId, user_id: currentUser }, { onConflict: 'post_id,user_id', ignoreDuplicates: true }));
      return !existing;
    },
    async addComment(postId, value) { return unwrap(await client.from('wwh_comments').insert({ post_id: postId, user_id: userId(), body: textValue(value, 2000, 'Comment', true) }).select('*').single()); },
    async deletePost(postId) {
      const removed = unwrap(await client.from('wwh_posts').delete().eq('id', postId).eq('user_id', userId()).select('id'));
      if (!removed.length) throw new Error('Post not found, or you no longer have permission to delete it.');
    },
    async deleteMedia(mediaId) {
      const row = unwrap(await client.from('wwh_media').select('*').eq('id', mediaId).eq('user_id', userId()).single());
      // Delete storage first: failed database deletion can be retried without orphaning the original.
      unwrap(await client.storage.from(BUCKET).remove([row.storage_path]));
      const removed = unwrap(await client.from('wwh_media').delete().eq('id', mediaId).eq('user_id', userId()).select('id'));
      if (!removed.length) throw new Error('The original was removed, but its gallery entry could not be removed. Refresh and retry.');
    },
    async createInvite(tripId) { userId(); return unwrap(await client.rpc('wwh_create_invite', { p_trip_id: tripId })); },
    async revokeInvites(tripId) { userId(); unwrap(await client.rpc('wwh_revoke_invites', { p_trip_id: tripId })); },
    async removeMember(tripId, targetUserId) { userId(); unwrap(await client.rpc('wwh_remove_member', { p_trip_id: tripId, p_user_id: targetUserId })); },
    async updateProfile(value) {
      const display_name = textValue(value, 60, 'Display name', true);
      const result = unwrap(await client.from('wwh_profiles').update({ display_name }).eq('id', userId()).select('id').single());
      store.user.display_name = display_name; return result;
    },
    async downloadMedia(media) { userId(); return unwrap(await client.storage.from(BUCKET).download(media.storage_path)); },
    dispose() { disposed = true; authVersion++; listeners.clear(); subscription?.unsubscribe(); client?.removeAllChannels(); }
  });
  return store;
}

export function createStore(mode = 'auto') {
  if (!['auto', 'demo', 'cloud'].includes(mode)) throw new Error('Unknown data mode.');
  if (mode === 'auto') mode = isConfigured() ? 'cloud' : 'demo';
  return mode === 'cloud' ? createCloudStore() : createDemoStore();
}
