'use strict';

// Drive the trainer's own requestAnimationFrame tick from Playwright without
// patching app.js. Call installArrivalClock(page) before page.goto().
async function installArrivalClock(page) {
  await page.addInitScript(() => {
    const queue = [];
    let now = 0;
    window.requestAnimationFrame = callback => {
      queue.push(callback);
      return queue.length;
    };
    window.__arrivalClock = {
      run(steps, ms) {
        let ran = 0;
        const delta = Number.isFinite(ms) ? ms : 100;
        while (ran < steps && queue.length) {
          const batch = queue.splice(0, queue.length);
          now += delta;
          for (const callback of batch) callback(now);
          ran++;
        }
        return ran;
      }
    };
  });
}

async function snapshot(page) {
  return page.evaluate(() => window.__trainerSnapshot());
}

async function tickChunk(page, steps) {
  return page.evaluate(n => window.__arrivalClock.run(n, 100), steps);
}

async function settle(page) {
  await page.waitForTimeout(50);
  await tickChunk(page, 1);
}

async function reply(page) {
  const open = await page.locator('#arrivalDialog').evaluate(dialog => dialog.open);
  if (!open) await page.click('#atcBtn');
  await page.locator('[data-radio="readback"]').click();
  if (!open) await page.click('#arrivalClose');
}

// Select a STAR from the open CDU ARR EHEH page, paging forward if needed.
async function pickCduStar(page, starId) {
  const wanted = String(starId).toUpperCase();
  for (let i = 0; i < 4; i++) {
    const lsk = await page.evaluate((id) => {
      for (const cell of document.querySelectorAll('#arrivalCDU .cdu-cell')) {
        const text = (cell.innerText || '').replace(/\s+/g, ' ').trim();
        if (new RegExp(`^STAR\\s+${id}(?:<|$)`).test(text)) {
          return cell.getAttribute('data-cell-lsk');
        }
      }
      return null;
    }, wanted);
    if (lsk) {
      await page.locator(`#arrivalCDU [data-lsk="${lsk}"]`).click();
      return lsk;
    }
    await page.locator('#arrivalCDU [data-key="NEXT"]').click();
  }
  throw new Error(`STAR ${starId} not found in CDU arrival list`);
}

async function advanceUntil(page, predicate, options) {
  const opts = options || {};
  const limit = opts.limit || 80000;
  const chunk = opts.chunk || 100;
  let steps = 0;
  while (steps < limit) {
    const state = await snapshot(page);
    if (predicate(state)) {
      await settle(page);
      return state;
    }
    const ran = await tickChunk(page, Math.min(chunk, limit - steps));
    if (!ran) break;
    steps += ran;
  }
  throw new Error('advanceUntil timed out');
}

async function advanceToPending(page, stage, options) {
  const opts = options || {};
  const limit = opts.limit || 80000;
  let steps = 0;
  while (steps < limit) {
    const state = await snapshot(page);
    const radio = state.sim.radio;
    if (radio && radio.pending) {
      if (radio.stage === stage) {
        await settle(page);
        return state;
      }
      if (!opts.autoAck) throw new Error(`unexpected pending ${radio.stage} before ${stage}`);
      await reply(page);
      continue;
    }
    const ran = await tickChunk(page, 100);
    if (!ran) break;
    steps += ran;
  }
  throw new Error(`timed out advancing to ${stage}`);
}

module.exports = {
  installArrivalClock,
  snapshot,
  advanceUntil,
  advanceToPending,
  reply,
  pickCduStar
};
