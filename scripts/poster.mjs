/**
 * 封面 / 首图渲染：一张图 + 一句标题 → 1080×1440 的四种版式。
 *
 * 跟 card-carousel 那套逐帧渲染不同，这里只截一帧（静态版式），
 * 不需要时间表、不需要音轨：拼 HTML → Chromium 截图 → PNG。
 *
 * 四套版式故意走四种排版逻辑，而不是同一种压图换配色：
 *   tilt    斜卡：纸底 + 倾斜的图卡 + 标题压在卡片边缘
 *   rail    侧栏：左侧砖红竖栏 + 右侧满幅图 + 栏内大标题
 *   duotone 压色：整图压成砖红单色 + 描边数字 + 底部粗标题
 *   stamp   胶带：满幅图 + 斜贴的纸条，标题写在纸上
 *
 * 用法：node scripts/poster.mjs <spec.json>
 * spec：{ image, title, subtitle, kicker, badge, width, height, outDir, layouts }
 * 图片路径相对 spec 所在目录。
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser.mjs';

const LAYOUTS = ['tilt', 'rail', 'duotone', 'stamp'];
const FONT_STACK = `"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Source Han Sans SC", sans-serif`;
const MONO_STACK = `"Cascadia Mono", "Consolas", "SF Mono", monospace`;

const PAPER = '#f4ede2';
const INK = '#221d1a';
const ACCENT = '#c4553f';

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

/** 纸面颗粒：一层极淡的噪点，纯 CSS 做不出这种手感。 */
const GRAIN = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3"/><feColorMatrix type="saturate" values="0"/></filter><rect width="180" height="180" filter="url(#n)" opacity="0.42"/></svg>`,
)}`;

function body({ layout, imageUrl, title, subtitle, kicker, badge, width }) {
    if (layout === 'tilt') {
        return `
  <div class="stage paper">
    <div class="rail top">
      <span class="mono">${escapeHtml(kicker)}</span>
      <span class="mono dim">${escapeHtml(badge)}</span>
    </div>
    <div class="card-tilt">
      <img class="photo" src="${imageUrl}" />
      <span class="card-no mono">01</span>
    </div>
    <div class="tilt-text">
      <h1 class="title ink" data-fit="1" data-max-lines="2">${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="sub ink-dim">${escapeHtml(subtitle)}</p>` : ''}
    </div>
  </div>`;
    }

    if (layout === 'rail') {
        return `
  <div class="stage split">
    <div class="panel">
      <div class="panel-top">
        <span class="dot"></span>
        <span class="mono side">${escapeHtml(kicker)}</span>
      </div>
      <div class="panel-text">
        <h1 class="title light" data-fit="1" data-max-lines="3">${escapeHtml(title)}</h1>
        ${subtitle ? `<p class="sub light-dim">${escapeHtml(subtitle)}</p>` : ''}
      </div>
      <div class="panel-bottom mono">${escapeHtml(badge)}</div>
    </div>
    <div class="bleed"><img class="photo" src="${imageUrl}" /></div>
  </div>`;
    }

    if (layout === 'duotone') {
        return `
  <div class="stage duo">
    <img class="photo tone" src="${imageUrl}" />
    <div class="wash"></div>
    <div class="shade"></div>
    <div class="big-number mono">${escapeHtml(badge.replace(/[^\d]/g, '') || '01')}</div>
    <div class="duo-text">
      <span class="mono accent-line">${escapeHtml(kicker)}</span>
      <h1 class="title light" data-fit="1" data-max-lines="2">${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="sub light-dim">${escapeHtml(subtitle)}</p>` : ''}
    </div>
  </div>`;
    }

    return `
  <div class="stage stamp">
    <img class="photo" src="${imageUrl}" />
    <div class="shade"></div>
    <div class="tape">
      <span class="mono tape-kicker">${escapeHtml(kicker)}</span>
      <h1 class="title ink" data-fit="1" data-max-lines="2">${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="sub ink-dim">${escapeHtml(subtitle)}</p>` : ''}
    </div>
    <div class="seal"><span>${escapeHtml(badge)}</span></div>
  </div>`;
}

function pageHtml(options) {
    const { width, height } = options;
    return `<!doctype html><html><head><meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { width: ${width}px; height: ${height}px; }
  body { font-family: ${FONT_STACK}; -webkit-font-smoothing: antialiased; background: ${PAPER}; }
  .mono { font-family: ${MONO_STACK}; letter-spacing: .16em; text-transform: uppercase; }
  .stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; }
  .photo { width: 100%; height: 100%; object-fit: cover; display: block; }
  .title { font-weight: 900; line-height: 1.1; letter-spacing: -0.02em; text-wrap: balance; }
  .light { color: #fdf8f1; } .ink { color: ${INK}; }
  .dim { color: rgba(34,29,26,.45); } .ink-dim { color: rgba(34,29,26,.62); }
  .light-dim { color: rgba(255,255,255,.74); }
  .sub { font-size: 30px; line-height: 1.5; font-weight: 400; }

  /* ---- 斜卡 ---- */
  .paper { background: ${PAPER}; }
  .paper::after { content: ""; position: absolute; inset: 0; background-image: url("${GRAIN}"); opacity: .5; mix-blend-mode: multiply; pointer-events: none; }
  .rail.top { position: absolute; left: ${Math.round(width * 0.072)}px; right: ${Math.round(width * 0.072)}px; top: ${Math.round(height * 0.045)}px; display: flex; justify-content: space-between; font-size: 22px; }
  .card-tilt { position: absolute; left: 50%; top: ${Math.round(height * 0.085)}px; width: ${Math.round(width * 0.7)}px; height: ${Math.round(width * 0.84)}px; transform: translateX(-50%) rotate(-3.4deg); border-radius: 20px; overflow: hidden; border: 7px solid #fff; box-shadow: 0 42px 90px rgba(45,32,24,.38), 0 6px 14px rgba(45,32,24,.16); }
  .card-no { position: absolute; right: 18px; top: 14px; font-size: 22px; color: rgba(255,255,255,.9); text-shadow: 0 2px 10px rgba(0,0,0,.5); }
  .tilt-text { position: absolute; left: ${Math.round(width * 0.075)}px; right: ${Math.round(width * 0.075)}px; bottom: ${Math.round(height * 0.05)}px; display: flex; flex-direction: column; gap: 14px; }
  .tilt-text .title { font-size: ${Math.round(width * 0.098)}px; }

  /* ---- 侧栏 ---- */
  .split { display: flex; background: #201a17; }
  .panel { position: relative; width: 40%; height: 100%; background: ${ACCENT}; padding: ${Math.round(width * 0.06)}px ${Math.round(width * 0.05)}px; display: flex; flex-direction: column; justify-content: space-between; }
  .panel-top { display: flex; align-items: center; gap: 10px; }
  .panel-top .dot { width: 12px; height: 12px; border-radius: 99px; background: #fff; opacity: .85; }
  .panel .side { font-size: 20px; color: rgba(255,255,255,.82); }
  .panel-text { display: flex; flex-direction: column; gap: 18px; }
  .panel-text .title { font-size: ${Math.round(width * 0.086)}px; }
  .panel-text .sub { font-size: 26px; }
  .panel-bottom { font-size: 20px; color: rgba(255,255,255,.7); }
  .bleed { position: relative; width: 60%; height: 100%; }

  /* ---- 压色 ---- */
  .duo { background: #1b1512; }
  .tone { filter: grayscale(1) contrast(1.12) brightness(.92); }
  .wash { position: absolute; inset: 0; background: ${ACCENT}; mix-blend-mode: multiply; opacity: .62; }
  .duo .shade { position: absolute; inset: 0; background: linear-gradient(to top, rgba(20,12,9,.9) 0%, rgba(20,12,9,.45) 34%, rgba(20,12,9,0) 64%); }
  .big-number { position: absolute; right: ${Math.round(width * 0.08)}px; top: ${Math.round(height * 0.03)}px; font-family: Impact, ${MONO_STACK}; font-size: ${Math.round(width * 0.36)}px; line-height: .88; color: transparent; -webkit-text-stroke: 2px rgba(255,255,255,.32); }
  .duo-text { position: absolute; left: ${Math.round(width * 0.072)}px; right: ${Math.round(width * 0.072)}px; bottom: ${Math.round(height * 0.06)}px; display: flex; flex-direction: column; gap: 18px; }
  .duo-text .title { font-size: ${Math.round(width * 0.115)}px; }
  .accent-line { font-size: 22px; color: #ffd9cb; display: inline-block; border-left: 4px solid ${ACCENT}; padding-left: 14px; }

  /* ---- 胶带 ---- */
  .stamp { background: #14100e; }
  .stamp .shade { position: absolute; inset: 0; background: rgba(16,11,9,.34); }
  .tape { position: absolute; left: -4%; right: -4%; top: 13%; transform: rotate(-2.6deg); background: ${PAPER}; padding: ${Math.round(width * 0.05)}px ${Math.round(width * 0.09)}px; display: flex; flex-direction: column; gap: 12px; box-shadow: 0 26px 60px rgba(0,0,0,.42); }
  .tape-kicker { font-size: 20px; color: ${ACCENT}; }
  .tape .title { font-size: ${Math.round(width * 0.1)}px; }
  .seal { position: absolute; right: ${Math.round(width * 0.08)}px; bottom: ${Math.round(height * 0.06)}px; width: ${Math.round(width * 0.13)}px; height: ${Math.round(width * 0.13)}px; border: 3px solid rgba(253,248,241,.8); border-radius: 99px; display: grid; place-items: center; transform: rotate(-8deg); }
  .seal span { font-size: 20px; letter-spacing: .04em; color: rgba(253,248,241,.9); font-weight: 700; }
</style></head>
<body>
${body(options)}
<script>
  /**
   * 标题适配：先按可用宽度自己断行（优先在标点后断），
   * 再从原字号往下试，直到不超过两行且每行都在框内。
   * 只缩小不断行会把长标题压成一堆小字，只断行不缩会顶出卡片。
   */
  (function () {
    const ctx = document.createElement('canvas').getContext('2d');
    const breakable = '，。！？；：、,.!?;:';
    const measure = (text, font) => {
      ctx.font = font;
      return ctx.measureText(text).width;
    };
    const wrap = (text, font, limit) => {
      const lines = [];
      let line = '';
      for (const ch of Array.from(text)) {
        const next = line + ch;
        if (line && measure(next, font) > limit) {
          let cut = -1;
          for (let k = line.length - 1; k >= Math.max(0, line.length - 6); k -= 1) {
            if (breakable.indexOf(line[k]) >= 0) {
              cut = k + 1;
              break;
            }
          }
          if (cut > 0) {
            lines.push(line.slice(0, cut));
            line = line.slice(cut) + ch;
          } else {
            lines.push(line);
            line = ch;
          }
        } else {
          line = next;
        }
      }
      if (line) lines.push(line);
      return lines;
    };

    document.querySelectorAll('[data-fit]').forEach((el) => {
      const limit = el.clientWidth || el.parentElement.clientWidth;
      const maxLines = Number(el.dataset.maxLines) || 2;
      const raw = (el.textContent || '').trim();
      if (!raw || !limit) return;
      const style = getComputedStyle(el);
      const base = parseFloat(style.fontSize);
      const stack = style.fontFamily;
      const weight = style.fontWeight;
      let best = { size: base, lines: [raw] };
      for (let size = base; size >= 26; size -= 2) {
        const font = weight + ' ' + size + 'px ' + stack;
        const lines = raw
          .split(/\r?\n/)
          .flatMap((part) => wrap(part, font, limit));
        best = { size, lines };
        if (lines.length <= maxLines) break;
      }
      el.textContent = '';
      best.lines.forEach((line, index) => {
        if (index) el.appendChild(document.createElement('br'));
        el.appendChild(document.createTextNode(line));
      });
      el.style.fontSize = best.size + 'px';
    });
  })();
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
            const html = pageHtml({
                layout,
                imageUrl,
                title: spec.title || '',
                subtitle: spec.subtitle || '',
                kicker: spec.kicker || '灵境画布',
                badge: spec.badge || '15s',
                width,
                height,
            });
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
