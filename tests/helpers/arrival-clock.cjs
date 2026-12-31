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
  reply
};
