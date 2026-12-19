import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('the trailer never replaces the offline game or enters its install list', async () => {
  const location = new URL('https://example.org/excavate-test/sw.js?release=202');
  const handlers = {};
  const self = { location, addEventListener(type, handler) { handlers[type] = handler; } };
  const fetch = async () => ({ ok: true, clone() { return this; } });
  const writes = [];
  const caches = { open: async () => ({ put: key => writes.push(key), match: () => null }) };
  const source = readFileSync(new URL('../sw.js',import.meta.url), 'utf8');
  const files = runInNewContext(source+'\nFILES', {self, location, URL, caches, fetch});
  assert.equal(files.some(file => file.includes('trailer/')),false);
  function request(path, mode) {
    let response;
    handlers.fetch({
      request: { url:new URL(path,location).href, method:'GET', mode, headers:new Headers() },
      respondWith(promise) { response = promise; },
    });
    return response;
  }
  for (const path of ['trailer','trailer/','trailer/index.html?watch=1','trailer/excavate-v1.mp4']) {
    assert.equal(request(path,'navigate'),undefined);
  }
  for (const path of ['trailer/english.vtt','trailer/poster.jpg','trailer/excavate-v1.webm']) {
    assert.equal(request(path,'no-cors'),undefined);
  }
  await request('index.html?seed=123','navigate');
  assert.deepEqual(writes,['./index.html']);
});
