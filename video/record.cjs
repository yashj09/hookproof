const { chromium } = require('/Users/yashj/.npm/_npx/e41f203b7505f1fb/node_modules/playwright');
const U = 'https://hookproof-three.vercel.app', AG = '0x95A3DC92008226464364e0607339eb0833393e50';
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', recordVideo: { dir: __dirname + '/raw', size: { width: 1440, height: 900 } } });
  const page = await ctx.newPage(); const created = Date.now();
  await page.goto(U + '/', { waitUntil: 'networkidle' });
  await page.evaluate(() => { try { localStorage.setItem('theme', 'dark'); document.documentElement.classList.add('dark'); } catch {} });
  await page.waitForTimeout(600);
  const t0 = Date.now(); console.log('OFFSET', (t0 - created) / 1000);
  const at = async (s) => { const d = t0 + s * 1000 - Date.now(); if (d > 0) await page.waitForTimeout(d); };
  const scroll = (y, ms = 2200) => page.evaluate(([y, ms]) => new Promise(r => { const s = scrollY, t = performance.now(); (function f(n) { const k = Math.min(1, (n - t) / ms), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; scrollTo(0, s + (y - s) * e); k < 1 ? requestAnimationFrame(f) : r(); })(t); }), [y, ms]);
  const go = (p) => page.goto(p.startsWith('http') || p.startsWith('file') ? p : U + p, { waitUntil: 'domcontentloaded' }).catch(() => {});
  // S1 home hero
  await page.mouse.move(300, 300); await at(4); await page.mouse.move(700, 420, { steps: 40 }); await at(12); await page.mouse.move(420, 520, { steps: 40 });
  // S2 receipt + findings
  await at(21); await page.mouse.move(1050, 360, { steps: 40 }); await at(28); await page.mouse.move(1100, 420, { steps: 30 });
  await at(35.5); await scroll(820, 2500); await at(43); await page.mouse.move(720, 500, { steps: 40 });
  // S3 leaderboard
  await at(48.3); await go('/hooks'); await at(53); await scroll(520, 7000);
  // S4 demo
  await at(61.8); await go('/demo'); await at(70); await scroll(330, 3500); await at(81); await page.mouse.move(980, 420, { steps: 30 }); await at(86.5); await scroll(830, 3000);
  // S5 agents
  await at(91.7); await go('/agents'); await at(96); await scroll(560, 3000); await at(103); await scroll(380, 2500); await at(108); await scroll(900, 3000);
  // S6 terminal
  await at(111.6); await go('file://' + __dirname + '/terminal.html');
  // S7 agent profile
  await at(136.2); await go('/agents/' + AG); await at(142); await scroll(420, 4000);
  // S8 swap then home
  await at(151); await go('/swap'); await at(155); await scroll(360, 2500); await at(158.5); await page.mouse.move(600, 500, { steps: 30 });
  await at(161.5); await go('/'); await at(168.6);
  await ctx.close(); await browser.close(); console.log('VIDEO', await page.video().path());
})();
