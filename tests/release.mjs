import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {VERSION,BADGE,BUILD_LABEL} from '../src/version.js';

const source=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');

test('visible game badge, release stamp and offline worker describe the same release',()=>{
  const label=source('BUILD.txt').trim();
  const main=source('src/main.js'),html=source('index.html');
  assert.equal(BUILD_LABEL,label);
  assert.ok(label.startsWith('Build '+VERSION+' - '));
  assert.equal(BADGE,'b'+VERSION);
  assert.ok(main.includes('buildBadge.textContent = `${BADGE} · '));
  assert.ok(html.includes("startsWith('"+BADGE+" ')"));
  const release=html.match(/sw\.js\?release=(\d+)/)[1];
  assert.ok(main.includes('sw.js?release='+release+"'"));
  assert.ok(source('sw.js').includes("PREFIX+'"+release+"-"));
});
