// Boeing 737 MAX CDU physical layout (FCOM 11.10.1 / 11.10.4).
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    const base = process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href;
    const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
    await p.goto(url);
    await p.click('#setupModeManual');
    await p.click('#setupStart');
    await p.waitForTimeout(120);
    await p.click('#atcBtn');
    const measure = () => p.evaluate(() => {
      const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
      return {
        bezel: box(document.querySelector('.cdu-bezel')),
        screen: box(document.querySelector('.cdu-screen')),
        keys: [...document.querySelectorAll('.cdu-key')].map(el => ({
          key: el.dataset.key, text: el.innerText.replace(/\s+/g, ' ').trim(), box: box(el),
          overflow: el.scrollWidth > el.clientWidth + 1, font: getComputedStyle(el).fontFamily
        })),
        lsk: [...document.querySelectorAll('.cdu-lsk')].map(el => ({ key: el.dataset.lsk, box: box(el) })),
        oldChrome: !!document.querySelector('.cdu-topbar, .cdu-msg')
      };
    });
    const m = await measure();
    assert.equal(m.oldChrome, false);
    const byKey = Object.fromEntries(m.keys.map(k => [k.key, k]));
    const required = ['INIT REF','RTE','DEP ARR','ATC','VNAV','-BRT+','FIX','LEGS','HOLD','FMC COMM','PROG','EXEC',
      'MENU','N1 LIMIT','PREV','NEXT','A','B','C','D','E','F','G','H','I','J','K','L','M','N','O','P','Q','R','S','T','U','V','W','X','Y','Z','SP','DEL','/','CLR','1','2','3','4','5','6','7','8','9','.','0','+/-'];
    for (const key of required) assert.ok(byKey[key], 'missing key ' + key);
    assert.equal(m.keys.length, required.length);
    assert.equal(byKey['.'].text, '•');
    assert.ok(m.keys.every(k => !k.overflow && /Barlow Condensed/.test(k.font)));
    // No key overlaps another and every key stays on the painted face.
    for (let i = 0; i < m.keys.length; i++) {
      const a = m.keys[i].box;
      assert.ok(a.x >= m.bezel.x && a.r <= m.bezel.r && a.y >= m.bezel.y && a.b <= m.bezel.b);
      for (let j = i + 1; j < m.keys.length; j++) {
        const b = m.keys[j].box;
        assert.ok(a.r <= b.x + 0.5 || b.r <= a.x + 0.5 || a.b <= b.y + 0.5 || b.b <= a.y + 0.5,
          'keys overlap: ' + m.keys[i].key + ' / ' + m.keys[j].key);
      }
    }
    const row = names => names.map(n => byKey[n].box.y);
    const sameRow = (names, tol = 1.2) => assert.ok(Math.max(...row(names)) - Math.min(...row(names)) <= tol, names.join(' '));
    sameRow(['INIT REF','RTE','DEP ARR','ATC','VNAV']);
    sameRow(['FIX','LEGS','HOLD','FMC COMM','PROG']);
    sameRow(['MENU','N1 LIMIT','A','B','C','D','E']);
    sameRow(['PREV','NEXT','F','G','H','I','J']);
    sameRow(['1','2','3','K','L','M','N','O']);
    sameRow(['4','5','6','P','Q','R','S','T']);
    sameRow(['7','8','9','U','V','W','X','Y']);
    sameRow(['.','0','+/-','Z','SP','DEL','/','CLR']);
    // Horizontal order follows the real keypad rows.
    const x = n => byKey[n].box.x;
    for (const r of [['INIT REF','RTE','DEP ARR','ATC','VNAV','-BRT+'],['MENU','N1 LIMIT','A','B','C','D','E'],['1','2','3','K','L','M','N','O'],['.','0','+/-','Z','SP','DEL','/','CLR']]) {
      for (let i = 1; i < r.length; i++) assert.ok(x(r[i]) > x(r[i - 1]), r[i - 1] + ' should be left of ' + r[i]);
    }
    assert.ok(x('EXEC') > x('PROG') && byKey.EXEC.box.y > byKey['-BRT+'].box.y);
    assert.equal(m.lsk.length, 12);
    for (const k of m.lsk) {
      assert.ok(k.box.w > k.box.h, 'LSK must be horizontal: ' + k.key);
      assert.ok(k.box.x < m.screen.x || k.box.x > m.screen.r, 'LSK must flank screen: ' + k.key);
    }
    assert.ok(m.bezel.w / m.bezel.h > 0.64 && m.bezel.w / m.bezel.h < 0.73, 'CDU face aspect');
    assert.ok(m.screen.w > 300 && m.screen.h > 270);
    // Brightness rocker is operational.
    const root = p.locator('[data-cdu-root="737max"]');
    await p.locator('[data-key="-BRT+"]').click();
    assert.equal(await root.getAttribute('data-brightness'), '72');
    await p.locator('[data-key="-BRT+"]').click();
    assert.equal(await root.getAttribute('data-brightness'), '46');
    await p.locator('[data-key="-BRT+"]').click();
    assert.equal(await root.getAttribute('data-brightness'), '100');
    // EXEC annunciator exists as a separate lamp above its key.
    await p.locator('[data-key="DEP ARR"]').click();
    await p.locator('[data-lsk="2R"]').click();
    await p.locator('[data-lsk="2L"]').click();
    assert.equal(await p.locator('[data-key="EXEC"]').getAttribute('data-lit'), 'true');
    assert.ok(await p.locator('.cdu-exec-well .cdu-exec-lamp').evaluate(el => parseFloat(getComputedStyle(el).width) > 0));
    // Phone scale: no key text or dialog overflow.
    for (const width of [390, 320]) {
      await p.setViewportSize({ width, height: 844 });
      const phone = await measure();
      assert.ok(phone.keys.every(k => !k.overflow));
      for (const k of phone.keys) assert.ok(k.box.x >= phone.bezel.x && k.box.r <= phone.bezel.r);
      assert.ok(await p.locator('#arrivalDialog').evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    }
    assert.deepEqual(errors, []);
    console.log(`737 MAX CDU layout, ${required.length} keys, LSKs, annunciators, brightness and phone scale passed`);
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
