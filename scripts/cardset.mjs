/**
 * 图文卡组渲染：一组卡片（封面 / 内容 / 收尾）→ 每张一张 3:4 PNG。
 *
 * 用法：node scripts/cardset.mjs <spec.json> [--out 目录]
 * spec：{
 *   kicker, brand, width, height, outDir,
 *   end: boolean,                     // 是否补一张收尾卡（默认 true，卡数≥3 时）
 *   cards: [{ title, body, image? }]  // image 相对 spec 所在目录
 * }
 *
 * 只截静态页，不涉及时序；一次启动浏览器，逐张 setContent + screenshot。
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, link, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium } from 'playwright';

import { browserLaunchOptions } from './browser.mjs';
import { parseCli } from './cli.mjs';
import { buildCardHtml } from '../templates/card-set/scene.mjs';

const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const MAX_CARDS = 12;

async function ensureFonts(root) {
    await mkdir(path.join(root, 'fonts'), { recursive: true });
    for (const font of ['NotoSansSC.otf', 'JetBrainsMono.otf']) {
        const source = path.join(repository, 'assets/fonts', font);
        const target = path.join(root, 'fonts', font);
        if (existsSync(target)) continue;
        try {
            await link(source, target);
        } catch {
            await copyFile(source, target);
        }
    }
}

async function dataUrl(file) {
    const ext = path.extname(file).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    return `data:${mime};base64,${(await readFile(file)).toString('base64')}`;
}

export async function main(specPath, options = {}) {
    const specFile = path.resolve(specPath);
    const specDir = path.dirname(specFile);
    const spec = JSON.parse((await readFile(specFile, 'utf8')).replace(/^\uFEFF/, ''));
    const cards = (spec.cards || []).filter((card) => card && (card.title || card.image)).slice(0, MAX_CARDS);
    if (!cards.length) throw new Error('没有卡片内容（cards 为空）');

    const width = Number(spec.width) || 1080;
    const height = Number(spec.height) || 1440;
    const outDir = path.resolve(options.out || path.join(specDir, spec.outDir || '.'));
    await mkdir(outDir, { recursive: true });
    await ensureFonts(specDir);

    const withEnd = spec.end !== false && cards.length >= 3;
    const total = cards.length + (withEnd ? 1 : 0);
    const kicker = spec.kicker || '灵境画布';
    const brand = spec.brand || '灵境画布';

    // 图片位置相对 spec 目录；不存在的图直接忽略，卡片退回纯排版。
    const shots = [];
    for (const card of cards) {
        if (!card.image) {
            shots.push(null);
            continue;
        }
        const file = path.resolve(specDir, card.image);
        shots.push(existsSync(file) ? await dataUrl(file) : null);
    }

    const browser = await chromium.launch(browserLaunchOptions());
    const written = [];
    try {
        const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
        for (let i = 0; i < total; i++) {
            const isEnd = withEnd && i === cards.length;
            const role = isEnd ? 'end' : i === 0 ? 'cover' : 'body';
            const card = isEnd ? { title: spec.endTitle || '让内容登场', body: spec.endBody || '' } : cards[i];
            const html = buildCardHtml({
                role,
                index: i + 1,
                total,
                kicker,
                brand,
                title: card.title || '',
                body: card.body || '',
                imageUrl: isEnd ? undefined : shots[i] || undefined,
                width,
                height,
            });
            await page.setContent(html, { waitUntil: 'load' });
            await page.evaluate(async () => {
                await document.fonts.ready;
                await Promise.all(Array.from(document.images).map((img) => (img.decode ? img.decode().catch(() => undefined) : undefined)));
            });
            const file = path.join(outDir, `card-${String(i + 1).padStart(2, '0')}.png`);
            await page.screenshot({ path: file, clip: { x: 0, y: 0, width, height } });
            written.push(path.basename(file));
            console.log(`卡片 ${i + 1}/${total}：${role} ${path.basename(file)}`);
        }
        await writeFile(path.join(outDir, 'cardset.json'), JSON.stringify({ ...spec, total, written }, null, 2) + '\n', 'utf8');
    } finally {
        await browser.close();
    }
    return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        const { values, positionals } = parseCli({ out: { type: 'string' } });
        if (values.help) console.log('用法：node scripts/cardset.mjs <spec.json> [--out 目录]');
        else if (!positionals[0]) throw new Error('缺少 spec.json 路径');
        else await main(positionals[0], { out: values.out });
    } catch (error) {
        console.error(error.stack || error.message);
        process.exitCode ||= 1;
    }
}
