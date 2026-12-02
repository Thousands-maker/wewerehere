import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePublicConfig, validateMediaFile, MAX_FILE_BYTES, createStore, remainingUploadFiles } from '../data.js';

const publicJWT = role => ['header', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.');

test('blank configuration remains a separate local preview', () => {
  assert.equal(validatePublicConfig('', ''), false);
  assert.equal(createStore('demo').mode, 'demo');
});

test('retrying a partial batch preserves the failed file even with identical filenames', () => {
  const first = {name:'IMG_0001.jpg',size:100};
  const second = {name:'IMG_0001.jpg',size:200};
  const third = {name:'IMG_0002.jpg',size:300};
  const files = [first,second,third];
  const retry = remainingUploadFiles(files,[{index:1,name:second.name,message:'Network interruption'}]);
  assert.deepEqual(retry,[second]);
  assert.equal(retry[0],second);
  assert.deepEqual(remainingUploadFiles(files,[]),[]);
});
test('only browser-safe public credentials can configure cloud mode', () => {
  const url = 'https://example.supabase.co';
  assert.equal(validatePublicConfig(url, 'sb_publishable_example123456789'), true);
  assert.equal(validatePublicConfig(url, publicJWT('anon')), true);
  assert.throws(() => validatePublicConfig(url, publicJWT('service_role')), /publishable key/);
  assert.throws(() => validatePublicConfig(url, 'sb_secret_should_never_ship'), /secret key/);
  assert.throws(() => validatePublicConfig(url, 'not-a-key'), /publishable key/);
  assert.throws(() => validatePublicConfig(url, ''), /both/);
});
test('configuration rejects insecure, credential-bearing and path URLs', () => {
  const key = 'sb_publishable_example123456789';
  for (const url of ['http://example.supabase.co', 'https://name:password@example.supabase.co', 'https://example.supabase.co/rest/v1', 'https://example.supabase.co/?token=x', 'https://example.supabase.co/#x']) {
    assert.throws(() => validatePublicConfig(url, key), /HTTPS/);
  }
});
test('original media validation rejects unsafe formats and over-limit uploads', () => {
  assert.deepEqual(validateMediaFile({ name: 'photo.jpeg', type: 'image/jpeg', size: 500 }), { mime: 'image/jpeg', extension: 'jpg' });
  assert.deepEqual(validateMediaFile({ name: 'PHOTO.HEIC', type: '', size: 500 }), { mime: 'image/heic', extension: 'heic' });
  assert.deepEqual(validateMediaFile({ name: 'movie.mov', type: 'video/quicktime', size: MAX_FILE_BYTES }), { mime: 'video/quicktime', extension: 'mov' });
  assert.throws(() => validateMediaFile({ name: 'active.svg', type: 'image/svg+xml', size: 100 }), /supported photo/);
  assert.throws(() => validateMediaFile({ name: 'fake.jpg', type: 'text/html', size: 100 }), /supported photo/);
  assert.throws(() => validateMediaFile({ name: 'movie.mp4', type: 'video/mp4', size: MAX_FILE_BYTES + 1 }), /50 MB/);
  assert.throws(() => validateMediaFile({ name: 'empty.jpg', type: 'image/jpeg', size: 0 }), /empty/);
});
