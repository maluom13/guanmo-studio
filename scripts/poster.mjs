/**
 * 封面 / 首图渲染：把一张图 + 一句标题排成 3:4 的封面。
 *
 * 跟 card-carousel 那套逐帧渲染不同，这里只截一帧（静态版式），
 * 所以不需要时间表、不需要音轨：build → 一个 HTML → Chromium 截图 → PNG。
 *
 * 用法：node scripts/poster.mjs <spec.json>
 * spec：
 *   { image, title, subtitle, kicker, width, height, outDir, layouts: ["bar","editorial","center"] }
 * 图片路径相对 spec 所在目录。
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser.mjs';

const LAYOUTS = ['bar', 'editorial', 'center'];
const FONT_STACK = `"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Source Han Sans SC", sans-serif`;

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function pageHtml({ imageUrl, title, subtitle, kicker, width, height, layout }) {
    const pad = Math.round(width * 0.075);
    const base = {
        bar: `
      <div class="stage bar">
        <img class="photo" src="${imageUrl}" />
        <div class="scrim"></div>
        <div class="stack bottom">
          ${kicker ? `<div class="kicker light"><span class="dot"></span>${escapeHtml(kicker)}</div>` : ''}
          <h1 class="title light" data-fit="1">${escapeHtml(title)}</h1>
          ${subtitle ? `<p class="sub light">${escapeHtml(subtitle)}</p>` : ''}
        </div>
      </div>`,
        editorial: `
      <div class="stage editorial">
        <div class="photo-wrap"><img class="photo" src="${imageUrl}" /></div>
        <div class="paper">
          ${kicker ? `<div class="kicker dark"><span class="dot"></span>${escapeHtml(kicker)}</div>` : ''}
          <h1 class="title dark" data-fit="1">${escapeHtml(title)}</h1>
          ${subtitle ? `<p class="sub dark">${escapeHtml(subtitle)}</p>` : ''}
        </div>
      </div>`,
        center: `
      <div class="stage center">
        <img class="photo" src="${imageUrl}" />
        <div class="veil"></div>
        <div class="stack middle">
          ${kicker ? `<div class="kicker light center-kicker"><span class="dot"></span>${escapeHtml(kicker)}</div>` : ''}
          <h1 class="title light center-title" data-fit="1">${escapeHtml(title)}</h1>
          ${subtitle ? `<p class="sub light center-sub">${escapeHtml(subtitle)}</p>` : ''}
        </div>
      </div>`,
    }[layout];

    return `<!doctype html><html><head><meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${width}px; height: ${height}px; }
  body { font-family: ${FONT_STACK}; -webkit-font-smoothing: antialiased; background: #14110f; }
  .stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  .photo { width: 100%; height: 100%; object-fit: cover; display: block; }
  .stack { position: absolute; left: ${pad}px; right: ${pad}px; display: flex; flex-direction: column; gap: ${Math.round(height * 0.016)}px; }
  .bottom { bottom: ${pad}px; }
  .middle { top: 50%; transform: translateY(-50%); align-items: center; text-align: center; }
  .scrim { position: absolute; inset: 0; background: linear-gradient(to top, rgba(8,6,5,.96) 0%, rgba(8,6,5,.86) 26%, rgba(8,6,5,.52) 50%, rgba(8,6,5,.14) 68%, rgba(8,6,5,0) 82%); }
  .veil { position: absolute; inset: 0; background: rgba(10,8,7,.46); }
  .kicker { display: flex; align-items: center; gap: 10px; font-size: ${Math.round(width * 0.026)}px; font-weight: 600; letter-spacing: .18em; text-transform: uppercase; }
  .kicker .dot { width: ${Math.round(width * 0.012)}px; height: ${Math.round(width * 0.012)}px; border-radius: 999px; background: #d1603f; }
  .kicker.light { color: rgba(255,255,255,.82); }
  .kicker.dark { color: rgba(43,39,36,.66); }
  .center-kicker { justify-content: center; }
  .title { font-weight: 800; line-height: 1.16; letter-spacing: -0.01em; }
  .title.light { color: #fdf8f1; text-shadow: 0 6px 28px rgba(0,0,0,.35); }
  .title.dark { color: #241f1c; }
  .center-title { font-size: ${Math.round(width * 0.108)}px; max-width: 86%; }
  .sub { font-weight: 400; line-height: 1.5; }
  .sub.light { color: rgba(255,255,255,.78); font-size: ${Math.round(width * 0.032)}px; }
  .sub.dark { color: rgba(43,39,36,.66); font-size: ${Math.round(width * 0.032)}px; }
  .center-sub { max-width: 82%; }
  .editorial .photo-wrap { position: absolute; inset: 0 0 ${Math.round(height * 0.38)}px 0; }
  .editorial .paper { position: absolute; left: 0; right: 0; bottom: 0; height: ${Math.round(height * 0.38)}px; background: #f3ece1; padding: ${pad}px; display: flex; flex-direction: column; justify-content: center; gap: ${Math.round(height * 0.016)}px; }
  .editorial .title { font-size: ${Math.round(width * 0.088)}px; }
  .bar .title { font-size: ${Math.round(width * 0.1)}px; }
</style></head>
<body>${base}
<script>
  // 标题按容器宽度自动缩字：不缩就会一行挤出画面
  document.querySelectorAll('[data-fit]').forEach((el) => {
    const box = el.parentElement;
    const limit = box.clientWidth;
    let size = parseFloat(getComputedStyle(el).fontSize);
    let guard = 0;
    while (el.scrollWidth > limit + 1 && size > 28 && guard < 80) {
      size -= 2;
      el.style.fontSize = size + 'px';
      guard += 1;
    }
  });
</script></body></html>`;
}

async function main() {
    const specPath = process.argv[2];
    if (!specPath) throw new Error('用法：node scripts/poster.mjs <spec.json>');
    const spec = JSON.parse(await readFile(specPath, 'utf8'));
    const specDir = path.dirname(path.resolve(specPath));
    const imagePath = path.resolve(specDir, spec.image);
    if (!existsSync(imagePath)) throw new Error(`找不到图片：${imagePath}`);

    const width = Number(spec.width) || 1080;
    const height = Number(spec.height) || 1440;
    const outDir = path.resolve(specDir, spec.outDir || '.');
    await mkdir(outDir, { recursive: true });
    const layouts = (spec.layouts || LAYOUTS).filter((item) => LAYOUTS.includes(item));

    // 用 data URL 而不是 file://：setContent 出来的页面是 about:blank，
    // 直接引用本地文件会被 Chromium 的文件访问策略拦掉（结果就是一张黑图）。
    const ext = path.extname(imagePath).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    const imageUrl = `data:${mime};base64,${(await readFile(imagePath)).toString('base64')}`;

    const browser = await chromium.launch(browserLaunchOptions());
    try {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
        const written = [];
        for (const layout of layouts) {
            const html = pageHtml({ imageUrl, title: spec.title || '', subtitle: spec.subtitle || '', kicker: spec.kicker || '', width, height, layout });
            await page.setContent(html, { waitUntil: 'load' });
            await page.evaluate(async () => {
                await document.fonts.ready;
                await Promise.all(Array.from(document.images).map((img) => (img.decode ? img.decode().catch(() => undefined) : undefined)));
            });
            const file = path.join(outDir, `${layout}.png`);
            await page.screenshot({ path: file, clip: { x: 0, y: 0, width, height } });
            written.push(file);
            console.log(`封面已出：${file}`);
        }
        await writeFile(path.join(outDir, 'poster.json'), JSON.stringify({ ...spec, layouts, written }, null, 2), 'utf8');
    } finally {
        await browser.close();
    }
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
