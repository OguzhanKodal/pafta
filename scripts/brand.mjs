import { chromium } from 'playwright';

const mark = '<path stroke="#8CE6CA" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none" d="M22 72V24h48v16m-48 2h19v30m0-17h29v17H22m29-48v18h19m-49 38v8m-9-17h8m51 10v7m1-16h9"/><circle cx="53" cy="55" r="2.3" fill="#8CE6CA"/>';
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  for (const [name, background, size] of [
    ['icon', '#111417', 580],
    ['android-icon-foreground', 'transparent', 555],
    ['android-icon-background', '#111417', 0],
    ['android-icon-monochrome', 'transparent', 555],
    ['splash-icon', 'transparent', 850],
  ]) {
    const art = name.endsWith('monochrome') ? mark.replaceAll('#8CE6CA', '#FFFFFF') : mark;
    await page.setContent(`<style>html,body{margin:0;background:${background};display:grid;place-items:center;height:100%}</style><svg width="${size}" height="${size}" viewBox="0 0 96 96">${art}</svg>`);
    await page.screenshot({ path: `assets/${name}.png`, omitBackground: background === 'transparent' });
  }
} finally {
  await browser.close();
}
