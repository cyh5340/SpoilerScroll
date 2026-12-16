// End to end in Chromium with the real model: choose English in the popup, let it download from Hugging Face,
// then check that a headline sharing no words with a page in history is flagged by meaning. Needs network access.
import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { resolve, join } from 'node:path';
const profile=await mkdtemp(join(tmpdir(),'spoilerscroll-meaning-'));
const extension=await mkdtemp(join(tmpdir(),'spoilerscroll-extension-'));
await cp(resolve('dist'),extension,{recursive:true});
const manifest=JSON.parse(await readFile(join(extension,'manifest.json'),'utf8'));
manifest.permissions.push('history');manifest.host_permissions=manifest.optional_host_permissions;
await writeFile(join(extension,'manifest.json'),JSON.stringify(manifest));
// Prefer the current Playwright install, then an existing cached Chromium.
function findChromium() {
 if(process.env.CHROMIUM_PATH)return process.env.CHROMIUM_PATH;
 if(existsSync(chromium.executablePath()))return chromium.executablePath();
 const cache=process.platform==='darwin'?join(homedir(),'Library/Caches/ms-playwright'):join(homedir(),'.cache/ms-playwright');
 if(!existsSync(cache))return undefined;
 const versions=readdirSync(cache).filter(name=>/^chromium-\d+$/.test(name)).sort((a,b)=>Number(b.split('-')[1])-Number(a.split('-')[1]));
 for(const version of versions)for(const suffix of ['chrome-mac/Chromium.app/Contents/MacOS/Chromium','chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium','chrome-linux/chrome','chrome-linux64/chrome','chrome-win/chrome.exe']) {
   const path=join(cache,version,suffix);if(existsSync(path))return path;
 }
}
const context=await chromium.launchPersistentContext(profile,{headless:true,executablePath:findChromium(),
  args:[`--disable-extensions-except=${extension}`,`--load-extension=${extension}`]});
const page$=(title,body='')=>`<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
const sites={
  'https://www.youtube.com/watch?v=oscars':page$('Every Academy Award winner this year - YouTube'),
  'https://news.example.com/':page$('Example News',
    '<article><h2><a href="https://news.example.com/oscars">Oscars 2026: full list of winners</a></h2></article>'+
    '<article><h2><a href="https://news.example.com/ocean">Scientists map the deepest ocean trench</a></h2></article>'),
};
await context.route(/^https:\/\/(www\.youtube\.com|news\.example\.com)\//,route=>{
  const body=sites[route.request().url()];
  return body?route.fulfill({contentType:'text/html',body}):route.fulfill({status:404,body:''});
});
const errors=[];
try {
  const worker=context.serviceWorkers()[0]??await context.waitForEvent('serviceworker');
  const id=new URL(worker.url()).host;
  const page=await context.newPage();
  await page.goto('https://www.youtube.com/watch?v=oscars');
  const popup=await context.newPage();popup.on('pageerror',e=>errors.push(e.message));
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.evaluate(()=>chrome.runtime.sendMessage({type:'SETTINGS',patch:{enabled:true}}));
  await popup.getByLabel('English').check();
  assert.match(await popup.locator('#apply-languages').innerText(),/Download and turn on \(23 MB\)/);
  const started=Date.now();
  await popup.locator('#apply-languages').click();
  await popup.waitForFunction(()=>/^On · [1-9]/.test(document.querySelector('#semantic-status').textContent),null,{timeout:600_000});
  console.log(`Model ready in ${Math.round((Date.now()-started)/1000)} s: ${await popup.locator('#semantic-status').innerText()}`);
  await page.goto('https://news.example.com/');
  const badge=page.locator('a[href="https://news.example.com/oscars"] + [data-spoilerscroll-ui="badge"]');
  // Post titles are embedded after the first lookup; the page rechecks every 5 s.
  await badge.waitFor({state:'attached',timeout:30_000});
  assert.equal(await page.locator('a[href="https://news.example.com/ocean"] + [data-spoilerscroll-ui="badge"]').count(),0,'unrelated headline is not flagged');
  await page.locator('a[href="https://news.example.com/oscars"]').click();
  const overlay=await page.waitForSelector('[data-spoilerscroll-ui="overlay"]',{state:'attached'});
  assert.ok(overlay);
  // Turning it off deletes the model and the offscreen page.
  await popup.locator('#remove-model').click();
  await popup.waitForFunction(()=>document.querySelector('#semantic-status').textContent==='');
  const contexts=await worker.evaluate(()=>chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']}));
  assert.equal(contexts.length,0,'offscreen page closed');
  assert.deepEqual(errors,[]);
  console.log('Meaning matching works end to end.');
} finally { await context.close(); }
