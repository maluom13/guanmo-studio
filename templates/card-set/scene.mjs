/**
 * 图文卡组：一次出 6~9 张 3:4 的卡，供小红书 / 视频号图文直接发。
 *
 * 跟单张封面不同，这里要的是「一组」：同一套页边距、同一套页码位置、
 * 同一条砖红短线，换内容不换骨架。只做三种角色：
 *   cover  封面卡：一句主张 + 编号，图可选（图在上、字在下）
 *   body   内容卡：小标题 + 两三行正文，图可选
 *   end    收尾卡：深色，一句落款 + 品牌
 *
 * 中文标题不能交给浏览器换行（会把「可以换掉了」断成 7+2），
 * 这里先按目标行数均分，再在标点附近找断点，最后按行数反推字号。
 */

const PAPER = '#f4ede2';
const INK = '#221d1a';
const DARK = '#161312';
const ACCENT = '#c4553f';

const FONT_SANS = `"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif`;
const FONT_MONO = `"JetBrains Mono", "Cascadia Mono", Consolas, monospace`;

const GRAIN = `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3"/><feColorMatrix type="saturate" values="0"/></filter><rect width="200" height="200" filter="url(#n)" opacity="0.5"/></svg>`,
)}`;

const BREAKABLE = '，。！？；：、,.!?;:';

function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

const pad2 = (value) => String(value).padStart(2, '0');
const weightOf = (char) => (char.charCodeAt(0) < 128 ? 0.56 : 1);

/** 先按行数均分，再在目标位置附近找标点；标点不许留在行首。 */
function wrapBalanced(text, maxWidth, size) {
    const chars = Array.from(String(text || '').replace(/\s+/g, ' ').trim());
    if (!chars.length) return [];
    const limit = maxWidth / size;
    let total = 0;
    for (const char of chars) total += weightOf(char);
    const count = Math.max(1, Math.ceil(total / limit));
    const target = total / count;
    const lines = [];
    let i = 0;
    while (i < chars.length) {
        let used = 0;
        let end = i;
        while (end < chars.length && used + weightOf(chars[end]) <= Math.max(target, 1)) {
            used += weightOf(chars[end]);
            end += 1;
        }
        if (end >= chars.length) {
            lines.push(chars.slice(i).join(''));
            break;
        }
        // 断点微调：往前找标点最多 3 个字，找不到再往后 2 个字
        let cut = -1;
        for (let k = end - 1; k >= Math.max(i + 1, end - 3); k--) {
            if (BREAKABLE.indexOf(chars[k]) >= 0) {
                cut = k + 1;
                break;
            }
        }
        if (cut < 0) {
            for (let k = end; k <= Math.min(chars.length - 1, end + 2); k++) {
                if (BREAKABLE.indexOf(chars[k]) >= 0) {
                    cut = k + 1;
                    break;
                }
            }
        }
        if (cut > i) end = cut;
        while (end < chars.length && BREAKABLE.indexOf(chars[end]) >= 0) end += 1;
        lines.push(chars.slice(i, end).join(''));
        i = end;
    }
    return lines;
}

/** 段落：保留用户的换行，每段再按宽度均衡断开。 */
function wrapParagraph(text, maxWidth, size) {
    return String(text || '')
        .split(/\r?\n/)
        .flatMap((line) => wrapBalanced(line, maxWidth, size));
}

/** 从大到小试字号，取第一个能压在 maxLines 行以内的。 */
function fitTitle(text, maxWidth, sizes, maxLines) {
    for (const size of sizes) {
        const lines = wrapBalanced(text, maxWidth, size);
        if (lines.length <= maxLines) return { size, html: lines.map(escapeHtml).join('<br>') };
    }
    const size = sizes[sizes.length - 1];
    const lines = wrapBalanced(text, maxWidth, size);
    return { size, html: lines.slice(0, maxLines + 1).map(escapeHtml).join('<br>') };
}

/**
 * @param {{
 *   role: 'cover' | 'body' | 'end',
 *   index: number, total: number,
 *   kicker: string, brand: string,
 *   title: string, body: string,
 *   imageUrl?: string,
 *   width: number, height: number,
 * }} data
 */
export function buildCardHtml(data) {
    const { width, height, role } = data;
    const pad = Math.round(width * 0.082);
    const frame = Math.round(width * 0.042);
    const avail = width - pad * 2;
    const counter = `${pad2(data.index)} / ${pad2(data.total)}`;
    const hasShot = Boolean(data.imageUrl);
    const image = hasShot ? `<div class="shot"><img src="${data.imageUrl}" alt="" /></div>` : '';
    const shotHeight = Math.round(height * (role === 'cover' ? 0.4 : 0.42));
    const paraSize = Math.round(width * 0.036);
    const leadSize = Math.round(width * 0.034);
    const asParagraph = (text, size, widthRatio) =>
        wrapParagraph(text, avail * widthRatio, size)
            .map(escapeHtml)
            .join('<br>');

    const head = `
    <header class="head">
      <span class="mono kicker"><i class="dot"></i>${escapeHtml(data.kicker)}</span>
      <span class="mono counter">${counter}</span>
    </header>`;

    let inner = '';
    if (role === 'cover') {
        const fitted = fitTitle(data.title, avail, hasShot ? [0.094, 0.084, 0.074, 0.066] : [0.128, 0.114, 0.1, 0.088], 2);
        inner = `
    ${head}
    <div class="stack ${hasShot ? 'with-shot' : ''}">
      ${image}
      <div class="text">
        <span class="tick"></span>
        <h1 class="title" style="font-size:${Math.round(fitted.size * width)}px">${fitted.html}</h1>
        ${data.body ? `<p class="lead">${asParagraph(data.body, leadSize, 0.92)}</p>` : ''}
      </div>
    </div>
    <footer class="foot">
      <span class="mono">${escapeHtml(data.brand)}</span>
      <span class="mono dim">图文 · ${counter}</span>
    </footer>`;
    } else if (role === 'body') {
        const fitted = fitTitle(data.title, avail, [0.072, 0.064, 0.056, 0.05], 2);
        inner = `
    ${head}
    <div class="stack ${hasShot ? 'with-shot' : ''}">
      ${image}
      <div class="text">
        <span class="tick"></span>
        <h2 class="heading" style="font-size:${Math.round(fitted.size * width)}px">${fitted.html}</h2>
        ${data.body ? `<p class="para">${asParagraph(data.body, paraSize, 0.94)}</p>` : ''}
      </div>
    </div>
    <footer class="foot">
      <span class="mono">${escapeHtml(data.brand)}</span>
      <span class="mono dim">${counter}</span>
    </footer>`;
    } else {
        const fitted = fitTitle(data.title || '让内容登场', avail, [0.1, 0.09, 0.08, 0.07], 3);
        inner = `
    <div class="end-wrap">
      <span class="mono end-kicker"><i class="dot"></i>${escapeHtml(data.kicker)}</span>
      <h1 class="end-title" style="font-size:${Math.round(fitted.size * width)}px">${fitted.html}</h1>
      ${data.body ? `<p class="end-lead">${asParagraph(data.body, leadSize, 0.88)}</p>` : ''}
      <div class="end-rule"></div>
      <span class="mono end-brand">${escapeHtml(data.brand)}</span>
    </div>
    <span class="mono end-counter">${counter}</span>`;
    }

    return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>图文卡</title>
<link rel="icon" href="data:,">
<style>
  @font-face { font-family: "Noto Sans SC"; src: url("./fonts/NotoSansSC.otf"); font-weight: 100 900; font-display: block; }
  @font-face { font-family: "JetBrains Mono"; src: url("./fonts/JetBrainsMono.otf"); font-weight: 100 800; font-display: block; }
  * { box-sizing: border-box; margin: 0; }
  html, body { background: #000; overflow: hidden; }
  .card { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; font-family: ${FONT_SANS}; background: ${PAPER}; color: ${INK}; }
  .card::after { content: ""; position: absolute; inset: 0; background-image: url("${GRAIN}"); opacity: 0.22; mix-blend-mode: multiply; pointer-events: none; }
  .rule-frame { position: absolute; inset: ${frame}px; border: 1px solid rgba(34,29,26,0.14); pointer-events: none; }
  .mono { font-family: ${FONT_MONO}; font-weight: 500; letter-spacing: 0.16em; }
  .dim { color: rgba(34,29,26,0.42); }

  header.head { position: absolute; left: ${pad}px; right: ${pad}px; top: ${Math.round(height * 0.055)}px; display: flex; align-items: center; justify-content: space-between; font-size: 22px; color: rgba(34,29,26,0.62); }
  .kicker { display: flex; align-items: center; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: ${ACCENT}; margin-right: 14px; }
  .counter { font-variant-numeric: tabular-nums; }

  .stack { position: absolute; left: ${pad}px; right: ${pad}px; top: ${Math.round(height * 0.135)}px; bottom: ${Math.round(height * 0.1)}px; display: flex; flex-direction: column; justify-content: center; }
  .stack.with-shot { justify-content: flex-start; }
  .shot { width: 100%; height: ${shotHeight}px; overflow: hidden; flex: none; }
  .shot img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .stack.with-shot .text { margin-top: ${Math.round(height * 0.042)}px; }

  .tick { display: block; width: 56px; height: 4px; background: ${ACCENT}; margin-bottom: 26px; }
  .cover .title { font-weight: 900; line-height: 1.14; letter-spacing: -0.03em; }
  .lead { margin-top: 24px; font-size: ${leadSize}px; line-height: 1.62; color: rgba(34,29,26,0.66); max-width: 92%; text-wrap: pretty; }
  .heading { font-weight: 900; line-height: 1.26; letter-spacing: -0.02em; }
  .para { margin-top: 26px; font-size: ${paraSize}px; line-height: 1.76; color: rgba(34,29,26,0.74); max-width: 94%; white-space: pre-wrap; text-wrap: pretty; }

  footer.foot { position: absolute; left: ${pad}px; right: ${pad}px; bottom: ${Math.round(height * 0.046)}px; display: flex; align-items: baseline; justify-content: space-between; font-size: 19px; color: rgba(34,29,26,0.5); }

  .card.end { background: ${DARK}; color: ${PAPER}; }
  .card.end::after { opacity: 0.1; }
  .end-wrap { position: absolute; left: ${pad}px; right: ${pad}px; top: 46%; transform: translateY(-50%); }
  .end-kicker { display: flex; align-items: center; font-size: 21px; letter-spacing: 0.22em; color: rgba(244,237,226,0.5); }
  .end-title { margin-top: 32px; font-weight: 900; line-height: 1.18; letter-spacing: -0.02em; }
  .end-lead { margin-top: 26px; font-size: ${leadSize}px; line-height: 1.7; color: rgba(244,237,226,0.62); max-width: 88%; }
  .end-rule { width: 96px; height: 4px; background: ${ACCENT}; margin-top: 44px; }
  .end-brand { display: block; margin-top: 24px; font-size: 20px; letter-spacing: 0.2em; color: rgba(244,237,226,0.56); }
  .end-counter { position: absolute; right: ${pad}px; bottom: ${Math.round(height * 0.046)}px; font-size: 18px; color: rgba(244,237,226,0.34); }
</style></head>
<body>
<div class="card ${role}">
  ${role === 'end' ? '' : '<div class="rule-frame"></div>'}
  ${inner}
</div>
</body></html>`;
}
