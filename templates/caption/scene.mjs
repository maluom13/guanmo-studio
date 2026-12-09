/**
 * 口播字幕片的场景层。
 *
 * 输入已经算好的数据（每句起止时间 + 音频波形包络），输出一个「给定任意时刻 t，
 * 画面状态唯一确定」的页面。这一点是逐帧截图能和音轨对齐的前提：没有随机、
 * 没有 CSS 动画时间轴，所有动效都从 t 推导出来。
 *
 * 两套版式走两种排版逻辑，不是换个颜色：
 *   paper   纸面：暖纸底 + 四周细边框 + 左对齐特粗标题，像一页校样
 *   cinema  银幕：近黑底 + 居中白字 + 顶部进度线，下面一条镜像波形
 *
 * 位置按竖版平台的安全区来排：文字在画面中部偏上，底部留 300px 给平台 UI，
 * 右侧留 110px 给按钮列，所以标题不会贴着边。
 */

const PAPER = '#f4ede2';
const INK = '#221d1a';
const ACCENT = '#c4553f';

const FONT_SANS = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;
const FONT_MONO = `"JetBrains Mono", "Cascadia Mono", Consolas, monospace`;

const GRAIN = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3"/><feColorMatrix type="saturate" values="0"/></filter><rect width="200" height="200" filter="url(#n)" opacity="0.5"/></svg>`,
)}`;

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

/**
 * @param {{
 *   sentences: { text: string, start: number, end: number }[],
 *   peaks: number[],
 *   duration: number,
 *   style: 'paper' | 'cinema',
 *   kicker: string,
 *   brand: string,
 *   width: number,
 *   height: number,
 *   fps: number,
 * }} data
 */
export function buildSceneHtml(data) {
    const { width, height, style } = data;
    const pad = Math.round(width * 0.089);
    const right = Math.round(width * 0.13);
    const payload = JSON.stringify({
        sentences: data.sentences,
        peaks: data.peaks,
        duration: data.duration,
        style,
        brand: data.brand || '灵境画布',
        fps: data.fps || 30,
    }).replace(/</g, '\\u003c');

    return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>口播字幕片</title>
<link rel="icon" href="data:,">
<style>
  @font-face { font-family: "Noto Sans SC"; src: url("./fonts/NotoSansSC.otf"); font-weight: 100 900; font-display: block; }
  @font-face { font-family: "JetBrains Mono"; src: url("./fonts/JetBrainsMono.otf"); font-weight: 100 800; font-display: block; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #000; overflow: hidden; }
  #stage { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; font-family: ${FONT_SANS}; }
  #gl { position: absolute; left: 0; top: 0; width: ${width}px; height: ${height}px; opacity: 0; pointer-events: none; }
  .mono { font-family: ${FONT_MONO}; font-weight: 500; }
  #hud { position: absolute; left: 0; top: 0; width: 2px; height: 2px; overflow: hidden; opacity: 0; }

  .frame { position: absolute; inset: ${Math.round(width * 0.05)}px; pointer-events: none; }
  header.top { position: absolute; display: flex; align-items: center; justify-content: space-between; }
  .kicker { display: flex; align-items: center; white-space: nowrap; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin-right: 14px; }
  #counter { font-variant-numeric: tabular-nums; }
  #hair { position: absolute; overflow: hidden; }
  #topfill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; }
  #stack { position: absolute; display: flex; flex-direction: column; }
  .prev { margin: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .caption { margin: 0; font-weight: 900; letter-spacing: -0.015em; will-change: transform, opacity; }
  .caption .line { display: block; }
  #wave { display: block; width: 100%; }
  .foot { position: absolute; }
  .track { position: relative; overflow: hidden; }
  #fill { position: absolute; left: 0; top: 0; bottom: 0; width: 0; }
  .meta { display: flex; justify-content: space-between; }

  /* ---------- 纸面 ---------- */
  #stage.paper { background: ${PAPER}; color: ${INK}; }
  .paper .frame { border: 1px solid rgba(34,29,26,0.13); }
  .paper header.top { top: ${Math.round(height * 0.052)}px; left: ${pad}px; right: ${pad}px; font-size: 22px; letter-spacing: 0.18em; color: rgba(34,29,26,0.58); }
  .paper .dot { background: ${ACCENT}; }
  .paper #hair { top: ${Math.round(height * 0.083)}px; left: ${pad}px; right: ${pad}px; height: 1px; background: rgba(34,29,26,0.16); }
  .paper #stack { left: ${pad}px; right: ${right}px; top: 0; bottom: 0; justify-content: center; align-items: flex-start; text-align: left; padding-bottom: ${Math.round(height * 0.055)}px; }
  .paper .prev { font-size: 33px; line-height: 1.45; color: rgba(34,29,26,0.34); margin-bottom: 30px; max-width: 100%; }
  .paper .caption { line-height: 1.26; }
  .paper .caption .off { color: rgba(34,29,26,0.54); }
  .paper .caption .on { color: ${INK}; }
  .paper .caption .cur { color: ${INK}; }
  .paper #wave { height: 84px; margin-top: 52px; }
  .paper .foot { left: ${pad}px; right: ${pad}px; bottom: ${Math.round(height * 0.086)}px; }
  .paper .track { height: 3px; background: rgba(34,29,26,0.14); }
  .paper #fill { background: ${ACCENT}; }
  .paper .meta { margin-top: 22px; font-size: 19px; letter-spacing: 0.16em; color: rgba(34,29,26,0.5); }
  .paper-grain { position: absolute; inset: 0; background-size: 220px 220px; opacity: 0.17; pointer-events: none; }
  .vignette { display: none; }

  /* ---------- 银幕 ---------- */
  #stage.cinema { background: #0c0a09; color: #f2ece1; }
  .cinema .frame { border: 1px solid rgba(242,236,225,0.08); }
  .cinema header.top { top: ${Math.round(height * 0.056)}px; left: ${pad}px; right: ${pad}px; font-size: 19px; letter-spacing: 0.30em; color: rgba(242,236,225,0.44); }
  .cinema .dot { background: ${ACCENT}; }
  .cinema #hair { top: 0; left: 0; right: 0; height: 3px; background: rgba(242,236,225,0.10); }
  .cinema #topfill { background: ${ACCENT}; }
  .cinema #stack { left: ${pad}px; right: ${pad}px; top: 0; bottom: 0; justify-content: center; align-items: center; text-align: center; padding-bottom: ${Math.round(height * 0.04)}px; }
  .cinema .prev { font-size: 31px; line-height: 1.42; color: rgba(242,236,225,0.24); margin-bottom: 36px; max-width: 100%; }
  .cinema .caption { line-height: 1.28; }
  .cinema .caption .off { color: rgba(242,236,225,0.44); }
  .cinema .caption .on { color: #f2ece1; }
  .cinema .caption .cur { color: #f2ece1; }
  .cinema #wave { height: 118px; margin-top: 60px; }
  .cinema .foot { left: ${pad}px; right: ${pad}px; bottom: ${Math.round(height * 0.07)}px; }
  .cinema .track { height: 0; background: transparent; }
  .cinema #fill { background: transparent; }
  .cinema .meta { font-size: 18px; letter-spacing: 0.24em; color: rgba(242,236,225,0.4); }
  .cinema .paper-grain { display: none; }
  .cinema .vignette { display: block; position: absolute; inset: 0; background: radial-gradient(ellipse at 50% 44%, rgba(0,0,0,0) 26%, rgba(0,0,0,0.62) 100%); pointer-events: none; }
</style></head>
<body>
<main id="stage" class="${style}">
  <canvas id="gl" width="${width}" height="${height}"></canvas>
  <div class="vignette"></div>
  <div class="paper-grain"></div>
  <div class="frame"></div>
  <header class="top"><span class="mono kicker"><i class="dot"></i>${escapeHtml(data.kicker)}</span><span class="mono" id="counter"></span></header>
  <div id="hair"><i id="topfill"></i></div>
  <div id="stack">
    <p class="prev" id="prev"></p>
    <h1 class="caption" id="caption"></h1>
    <canvas id="wave"></canvas>
  </div>
  <footer class="foot">
    <div class="track"><i id="fill"></i></div>
    <div class="meta"><span class="mono" id="tc"></span><span class="mono" id="tag"></span></div>
  </footer>
</main>
<div id="hud"></div>
<script type="module">
const DATA = ${payload};
const S = DATA.sentences;
const DUR = DATA.duration;
const STYLE = DATA.style;
const ACCENT = '${ACCENT}';
const WAVE_ON = STYLE === 'cinema' ? 'rgba(226,112,90,0.92)' : ACCENT;
const WAVE_OFF = STYLE === 'cinema' ? 'rgba(242,236,225,0.20)' : 'rgba(34,29,26,0.16)';

const cap = document.getElementById('caption');
const prev = document.getElementById('prev');
const counter = document.getElementById('counter');
const tc = document.getElementById('tc');
const tag = document.getElementById('tag');
const fill = document.getElementById('fill');
const topfill = document.getElementById('topfill');
const hud = document.getElementById('hud');
const wave = document.getElementById('wave');
const ctx = wave.getContext('2d');

tag.textContent = DATA.brand.toUpperCase() + ' · 24K';

function esc(value) {
  return String(value).replace(/[&<>]/g, function (c) { return c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'; });
}
function pad(n) { return n < 10 ? '0' + n : String(n); }
function clock(t) {
  const s = Math.max(0, Math.min(DUR, t));
  return pad(Math.floor(s / 60)) + ':' + pad(Math.floor(s % 60));
}
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

/** 字号按句子长度收：短句放大当标语，长句降级，最多三到四行。 */
function fitSize(text) {
  const n = Array.from(text).length;
  const base = STYLE === 'cinema' ? 92 : 88;
  if (n <= 9) return base + 18;
  if (n <= 13) return base + 10;
  if (n <= 19) return base;
  if (n <= 27) return base - 14;
  if (n <= 37) return base - 26;
  if (n <= 48) return base - 36;
  return base - 44;
}

function pickIndex(t) {
  let index = 0;
  for (let i = 0; i < S.length; i++) if (t >= S[i].start) index = i;
  return index;
}

let lastKey = '';
let lastLayout = { text: '', size: 0, lines: [] };

const BREAKABLE = '，。！？；：、,.!?;:';
const charWeight = function (c) { return c.charCodeAt(0) < 128 ? 0.55 : 1; };

/** 贪心填行：填到放不下为止，再在附近找标点微调断点。 */
function wrapChars(chars, limit) {
  const lines = [];
  let i = 0;
  while (i < chars.length) {
    let used = 0;
    let j = i;
    while (j < chars.length && used + charWeight(chars[j]) <= limit) {
      used += charWeight(chars[j]);
      j += 1;
    }
    if (j < chars.length) {
      let cut = -1;
      for (let k = j - 1; k <= Math.min(chars.length - 1, j + 3); k++) {
        if (BREAKABLE.indexOf(chars[k]) >= 0 && k >= j - 4) { cut = k + 1; break; }
      }
      if (cut < 0) {
        for (let k = j - 1; k >= Math.max(i + 1, j - 4); k--) {
          if (BREAKABLE.indexOf(chars[k]) >= 0) { cut = k + 1; break; }
        }
      }
      if (cut > i) j = cut;
      while (j < chars.length && BREAKABLE.indexOf(chars[j]) >= 0) j += 1;
    }
    lines.push(chars.slice(i, j).join(''));
    i = j;
  }
  return lines;
}

/** 中文断行：按可用宽度分行，末行太短（孤字）就收窄重排一次。 */
function layout(text, size) {
  if (lastLayout.text === text && lastLayout.size === size) return lastLayout.lines;
  const chars = Array.from(text);
  const base = (cap.clientWidth || 800) / size;
  let lines = wrapChars(chars, base);
  if (lines.length > 1 && Array.from(lines[lines.length - 1]).length < 4) {
    for (let step = 1; step <= 4; step++) {
      const next = wrapChars(chars, base - step * 0.7);
      if (next.length > lines.length) break;
      lines = next;
      if (Array.from(lines[lines.length - 1]).length >= 4) break;
    }
  }
  lastLayout = { text: text, size: size, lines: lines };
  return lines;
}

function setChars(lines, played) {
  let index = 0;
  let html = '';
  for (const line of lines) {
    html += '<span class="line">';
    for (const ch of line) {
      const cls = index < played ? 'on' : index === played ? 'cur' : 'off';
      html += '<span class="' + cls + '">' + esc(ch) + '</span>';
      index += 1;
    }
    html += '</span>';
  }
  cap.innerHTML = html;
}

/** 波形画在 canvas 上：48 根柱，比 48 个 div 便宜，也不会被子像素抖动。 */
function setupWave() {
  wave.width = Math.max(2, Math.round(wave.clientWidth));
  wave.height = Math.max(2, Math.round(wave.clientHeight));
}

function drawWave(t) {
  const w = wave.width;
  const h = wave.height;
  if (!w || !h) return;
  ctx.clearRect(0, 0, w, h);
  const peaks = DATA.peaks;
  const n = peaks.length;
  if (!n) return;
  const bw = Math.max(3, Math.round(w / 110));
  const gap = (w - bw * n) / Math.max(1, n - 1);
  const played = Math.round(clamp(t / DUR, 0, 1) * n);
  const mid = h / 2;
  for (let i = 0; i < n; i++) {
    const amp = 0.14 + clamp(peaks[i], 0, 1) * 0.86;
    const x = i * (bw + gap);
    ctx.fillStyle = i < played ? WAVE_ON : WAVE_OFF;
    let y;
    let bh;
    if (STYLE === 'cinema') {
      bh = Math.max(12, amp * (h - 6));
      y = mid - bh / 2;
    } else {
      bh = Math.max(12, amp * (h - 4));
      y = h - bh;
    }
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, Math.min(bw / 2, 3));
    ctx.fill();
  }
}

function render(t) {
  const i = pickIndex(t);
  const sentence = S[i];
  const span = Math.max(0.001, sentence.end - sentence.start);
  const progress = clamp((t - sentence.start) / span, 0, 1);
  const age = Math.max(0, t - sentence.start);
  const played = Math.floor(progress * Array.from(sentence.text).length);
  const key = i + ':' + played;
  if (key !== lastKey) {
    let size = fitSize(sentence.text);
    let lines = layout(sentence.text, size);
    let guard = 0;
    while (lines.length > 3 && guard < 4) {
      size -= 6;
      lines = layout(sentence.text, size);
      guard += 1;
    }
    cap.style.fontSize = size + 'px';
    setChars(lines, played);
    lastKey = key;
    hud.textContent = sentence.text;
  }
  const rise = 1 - Math.pow(1 - clamp(age / 0.34, 0, 1), 3);
  cap.style.opacity = rise.toFixed(3);
  cap.style.transform = 'translateY(' + (16 * (1 - rise)).toFixed(2) + 'px)';

  if (i > 0 && age < 1.1) {
    prev.textContent = S[i - 1].text;
    prev.style.opacity = (1 - age / 1.1).toFixed(3);
  } else {
    prev.style.opacity = 0;
  }

  counter.textContent = pad(i + 1) + ' / ' + pad(S.length);
  tc.textContent = clock(t) + ' / ' + clock(DUR);
  const pct = (clamp(t / DUR, 0, 1) * 100).toFixed(3) + '%';
  fill.style.width = pct;
  topfill.style.width = pct;
  drawWave(t);
}

/** 颗粒：一次性画成位图再用，比每帧重新栅格化 SVG 滤镜快好几倍。 */
function bakeGrain() {
  const node = document.querySelector('.paper-grain');
  if (!node) return;
  const tile = document.createElement('canvas');
  tile.width = 220;
  tile.height = 220;
  const g = tile.getContext('2d');
  const image = g.createImageData(tile.width, tile.height);
  for (let i = 0; i < image.data.length; i += 4) {
    const v = 120 + Math.random() * 135;
    image.data[i] = v;
    image.data[i + 1] = v;
    image.data[i + 2] = v;
    image.data[i + 3] = 255;
  }
  g.putImageData(image, 0, 0);
  node.style.backgroundImage = 'url(' + tile.toDataURL('image/png') + ')';
}

requestAnimationFrame(function () {
  bakeGrain();
  setupWave();
  render(0);
  window.__studio = { ready: true, seek: render, duration: DUR };
});
window.__studioErrors = [];
window.addEventListener('resize', function () { setupWave(); lastKey = ''; render(0); });
</script>
</body></html>`;
}
