// Setup, flight and ATC/CDU layout and touch reachability across viewports.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const viewports = [
  { name: 'desktop', width: 1440, height: 900, fitsAtc: true },
  { name: 'laptop', width: 1280, height: 720, fitsAtc: true },
  { name: 'tablet-landscape', width: 1024, height: 768, fitsAtc: true },
  { name: 'tablet-portrait', width: 768, height: 1024, fitsAtc: true },
  { name: 'phone', width: 390, height: 844, fitsAtc: true },
  { name: 'phone-short', width: 360, height: 740, fitsAtc: false },
  { name: 'phone-small', width: 320, height: 568, fitsAtc: false },
  { name: 'phone-landscape', width: 844, height: 390, fitsAtc: false },
];

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
  const base = process.env.URL || pathToFileURL(path.resolve(__dirname, '../index.html')).href;
  const url = base + (base.includes('?') ? '&' : '?') + 'setup=1';
  const errors = [];
  try {
    for (const vp of viewports) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width <= 1024, isMobile: vp.width <= 500 });
      const p = await ctx.newPage();
      p.setDefaultTimeout(10000);
      p.on('pageerror', e => errors.push(`${vp.name}: ${e.message}`));
      await p.goto(url);
      await p.waitForSelector('#setupDialog[open]');

      // Setup actions stay visible and uncovered on short/narrow screens.
      const setup = await p.evaluate(() => {
        const dialog = document.querySelector('#setupDialog');
        const actions = document.querySelector('.setup-actions');
        const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
        const hit = el => {
          const r = el.getBoundingClientRect();
          const node = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return node === el || el.contains(node);
        };
        const start = document.querySelector('#setupStart'), refresh = document.querySelector('#setupRefresh');
        const initial = {
          start: box(start), refresh: box(refresh), hitStart: hit(start), hitRefresh: hit(refresh),
          actions: box(actions), overflowX: dialog.scrollWidth > dialog.clientWidth + 1,
          sh: dialog.scrollHeight, ch: dialog.clientHeight,
        };
        dialog.scrollTop = dialog.scrollHeight;
        const weather = box(document.querySelector('#setupWeather'));
        const foot = box(actions);
        const bottom = { overlap: weather.b > foot.y + 1, scrollTop: dialog.scrollTop };
        dialog.scrollTop = 0;
        return { initial, bottom };
      });
      const s = setup.initial;
      for (const [name, b, hit] of [['Start arrival', s.start, s.hitStart], ['New random arrival', s.refresh, s.hitRefresh]]) {
        assert.ok(b.y >= -1 && b.b <= vp.height + 1, `${vp.name}: ${name} offscreen (${b.y}..${b.b}, h=${vp.height})`);
        assert.ok(b.x >= -1 && b.r <= vp.width + 1, `${vp.name}: ${name} clipped horizontally`);
        assert.ok(hit, `${vp.name}: ${name} obstructed`);
      }
      assert.equal(s.overflowX, false, `${vp.name}: setup dialog overflows horizontally`);
      assert.equal(setup.bottom.overlap, false, `${vp.name}: setup footer covers weather content at bottom`);

      await p.click('#setupStart');
      await p.waitForFunction(() => !document.querySelector('#setupDialog').open);

      const flight = await p.evaluate(() => {
        const bar = document.querySelector('.approach-bar');
        const visible = el => getComputedStyle(el).display !== 'none' && el.getBoundingClientRect().width > 0;
        const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
        const hit = el => { const r = el.getBoundingClientRect(); const n = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return n === el || el.contains(n); };
        const children = [...bar.children].filter(visible);
        const overlaps = [];
        for (let i = 0; i < children.length; i++) for (let j = i + 1; j < children.length; j++) {
          const a = children[i].getBoundingClientRect(), b = children[j].getBoundingClientRect();
          if (a.left < b.right - .5 && b.left < a.right - .5 && a.top < b.bottom - .5 && b.top < a.bottom - .5) overlaps.push([children[i].id || children[i].className, children[j].id || children[j].className]);
        }
        const controls = ['#approachBtn', '#atcBtn', '#arrivalRate', '#plateBtn'].map(sel => {
          const el = document.querySelector(sel);
          return { sel, box: box(el), hit: hit(el), inside: (() => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth; })() };
        });
        const topButtons = [...document.querySelectorAll('.topbar .top-actions button')].filter(visible).map(el => ({ sel: el.id || el.className, ...box(el) }));
        return { barBox: box(bar), barSh: bar.scrollHeight, barCh: bar.clientHeight, barOverlapX: bar.scrollWidth > bar.clientWidth + 1, overlaps, controls, topButtons };
      });
      assert.equal(flight.barOverlapX, false, `${vp.name}: approach bar overflows horizontally`);
      assert.ok(flight.barSh <= flight.barCh + 1, `${vp.name}: approach bar content clipped`);
      assert.deepEqual(flight.overlaps, [], `${vp.name}: approach bar children overlap`);
      for (const c of flight.controls) {
        assert.ok(c.inside, `${vp.name}: ${c.sel} outside viewport`);
        assert.ok(c.hit, `${vp.name}: ${c.sel} obstructed`);
      }
      const narrow = vp.width <= 820 || vp.height <= 500;
      if (narrow) {
        for (const c of flight.controls) assert.ok(c.box.h >= 25.5, `${vp.name}: ${c.sel} touch height ${c.box.h}`);
        for (const b of flight.topButtons) assert.ok(Math.min(b.w, b.h) >= 29.5, `${vp.name}: ${b.sel} topbar target ${b.w}x${b.h}`);
      }

      await p.click('#atcBtn');
      await p.waitForSelector('#arrivalDialog[open]');
      const atc = await p.evaluate(() => {
        const d = document.querySelector('#arrivalDialog');
        const box = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; };
        const hit = el => { const r = el.getBoundingClientRect(); const n = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return n === el || el.contains(n); };
        const lsk = document.querySelector('.cdu-lsk');
        const lr = lsk.getBoundingClientRect();
        const lskAt = (x, y) => {
          const n = document.elementFromPoint(x, y);
          return n && n.closest && n.closest('.cdu-lsk') === lsk;
        };
        const header = { pause: document.querySelector('#arrivalPause'), close: document.querySelector('#arrivalClose') };
        const bezel = box(document.querySelector('.cdu-bezel'));
        const screen = box(document.querySelector('.cdu-screen'));
        const initial = {
          box: box(d), sh: d.scrollHeight, ch: d.clientHeight, overX: d.scrollWidth > d.clientWidth + 1,
          overflowY: getComputedStyle(d).overflowY,
          headerHit: Object.fromEntries(Object.entries(header).map(([k, el]) => [k, { box: box(el), hit: hit(el) }])),
          lskHitUp: lskAt(lr.left + lr.width / 2, lr.top - 3),
          lskHitDown: lskAt(lr.left + lr.width / 2, lr.bottom + 3),
          bezel, screen,
        };
        d.scrollTop = d.scrollHeight;
        const last = document.querySelector('#arrivalCDU [data-key="CLR"]');
        const lr2 = last.getBoundingClientRect();
        const bottom = {
          scrollTop: d.scrollTop, max: d.scrollHeight - d.clientHeight,
          lastInside: lr2.top >= 0 && lr2.bottom <= innerHeight, lastHit: hit(last),
          headerHit: Object.fromEntries(Object.entries(header).map(([k, el]) => [k, hit(el)])),
        };
        d.scrollTop = 0;
        return { initial, bottom };
      });
      const a = atc.initial;
      assert.equal(a.overX, false, `${vp.name}: ATC dialog overflows horizontally`);
      assert.ok(['auto', 'scroll'].includes(a.overflowY), `${vp.name}: ATC dialog not scrollable`);
      for (const [k, v] of Object.entries(a.headerHit)) {
        assert.ok(v.box.y >= -1 && v.box.b <= vp.height + 1 && v.hit, `${vp.name}: ATC ${k} unreachable`);
        assert.ok(atc.bottom.headerHit[k], `${vp.name}: ATC ${k} lost while scrolled`);
      }
      assert.ok(a.lskHitUp && a.lskHitDown, `${vp.name}: CDU line-select touch area not enlarged`);
      assert.ok(a.bezel.w / a.bezel.h > 0.60 && a.bezel.w / a.bezel.h < 0.75, `${vp.name}: CDU face aspect changed`);
      assert.ok(a.screen.w > 180 && a.screen.h > 170, `${vp.name}: CDU screen too small`);
      if (vp.fitsAtc) {
        assert.ok(a.sh <= a.ch + 1, `${vp.name}: ATC dialog needs scrolling (${a.sh} > ${a.ch})`);
        assert.ok(a.box.y >= 0 && a.box.b <= vp.height, `${vp.name}: ATC dialog clipped vertically`);
      } else {
        assert.ok(atc.bottom.max > 0, `${vp.name}: compact ATC dialog should scroll`);
      }
      assert.ok(atc.bottom.lastInside && atc.bottom.lastHit, `${vp.name}: CDU CLR key unreachable after scroll`);
      await ctx.close();
    }
    // Legacy/free-play topbar keeps every control inside narrow viewports.
    for (const [w, h] of [[360, 800], [320, 640]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, isMobile: true });
      const p = await ctx.newPage();
      p.on('pageerror', e => errors.push(`${w} legacy: ${e.message}`));
      await p.goto(base.split('?')[0], { waitUntil: 'networkidle' });
      await p.waitForTimeout(250);
      const top = await p.evaluate(() => {
        const buttons = [...document.querySelectorAll('.topbar button')].filter(el => {
          const s = getComputedStyle(el), r = el.getBoundingClientRect();
          return s.display !== 'none' && s.visibility !== 'hidden' && r.width > 0 && r.height > 0;
        });
        return buttons.map(el => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { id: el.id || el.className, l: r.left, r: r.right, t: r.top, b: r.bottom, hit: !!hit && (hit === el || el.contains(hit) || hit.contains(el)) };
        });
      });
      for (const b of top) {
        assert.ok(b.l >= -0.5 && b.r <= w + 0.5, `${w} legacy: ${b.id} overflows topbar (${b.l}..${b.r})`);
        assert.ok(b.t >= -0.5 && b.b <= h, `${w} legacy: ${b.id} clipped vertically`);
        assert.ok(b.hit, `${w} legacy: ${b.id} obstructed`);
      }
      assert.ok(top.some(b => b.id === 'cameraBtn'), `${w} legacy: camera button missing`);
      await ctx.close();
    }
    assert.deepEqual(errors, [], 'page errors');
    console.log('flow-layout: ok');
  } finally {
    await browser.close();
  }
})();
