// Usage: node tools/shot.mjs out.png ["js to run in page"] [wait ms]
import { chromium } from 'playwright';
const [, , out, js = '', wait = '800'] = process.argv;
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }), p = await b.newPage({ viewport: { width: 1440, height: 860 } });
p.on('console', (m) => ['error', 'warning'].includes(m.type()) && console.log(m.type(), m.text().slice(0, 300))); p.on('pageerror', (e) => console.log('PAGEERROR', e.stack.slice(0, 600)));
await p.goto(process.env.URL ?? 'http://localhost:5199/'); await p.waitForFunction('window.r', null, { timeout: 60000 }); await p.waitForTimeout(700);
if (js) console.log(JSON.stringify(await p.evaluate(js))); await p.waitForTimeout(+wait); await p.screenshot({ path: out }); await b.close();
