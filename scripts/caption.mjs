/**
 * 口播字幕片：一段已经配好的语音 + 它的稿子 → 一条逐句出字的竖版片。
 *
 * 跟 card-carousel 的区别在于「时间表不是写死的」：这里从音频本身推出来。
 *   1. 按标点切句，按字数比例先分一版时间；
 *   2. 用 ffmpeg 的 silencedetect 找真实停顿，把句子边界吸到停顿中间
 *      （本地语音是按句合成再拼接的，句间有 0.12 秒空隙，这一步能对上真实的字口）；
 *   3. 抽音频包络做波形，逐帧渲染。
 *
 * 用法：node scripts/caption.mjs <spec.json> [--out 成片.mp4] [--draft] [--fps 30]
 * spec：{ text, audio, style: 'paper'|'cinema', kicker, brand, width, height, fps, tail }
 * audio 路径相对 spec 所在目录；渲染产物写到 spec 目录之外。
 */
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile, copyFile, link, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { parseCli } from './cli.mjs';
import { renderFilm } from './render.mjs';
import { buildSceneHtml } from '../templates/caption/scene.mjs';

const repository = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = process.env.FFPROBE || 'ffprobe';

const HARD = '。！？!?';
const SOFT = '，,；;、：:';
const AUDIO_EXT = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac'];

const chars = (value) => Array.from(String(value)).length;

function run(file, args, encoding = 'utf8') {
    const result = spawnSync(file, args, { encoding, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
    if (result.error) throw new Error(`无法运行 ${file}：${result.error.message}`);
    return result;
}

function audioDuration(file) {
    const result = run(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]);
    const value = Number(String(result.stdout).trim());
    if (!Number.isFinite(value) || value <= 0) throw new Error(`读不出音频时长：${file}`);
    return value;
}

/** 切句：先按句末标点切，太碎的并回上一句，太长的在逗号处断开。 */
export function splitSentences(raw) {
    const text = String(raw || '')
        .replace(/\r/g, '')
        .replace(/\n+/g, '。')
        .replace(/[ \t]+/g, ' ')
        .trim();
    const pieces = [];
    let buffer = '';
    for (const char of text) {
        buffer += char;
        if (HARD.includes(char)) {
            if (buffer.trim()) pieces.push(buffer.trim());
            buffer = '';
        }
    }
    if (buffer.trim()) pieces.push(buffer.trim());

    const merged = [];
    for (const piece of pieces) {
        if (merged.length && chars(piece) < 6) merged[merged.length - 1] += piece;
        else merged.push(piece);
    }

    const out = [];
    for (const piece of merged) {
        let rest = piece;
        while (chars(rest) > 42) {
            const head = Array.from(rest).slice(0, 42).join('');
            let cut = -1;
            for (let i = head.length - 1; i >= 12; i--) {
                if (SOFT.includes(head[i])) {
                    cut = i + 1;
                    break;
                }
            }
            if (cut < 0) cut = head.length;
            out.push(rest.slice(0, cut).trim());
            rest = rest.slice(cut).trim();
        }
        if (rest) out.push(rest);
    }
    return out.filter(Boolean);
}

/** 一句话「说多久」的估计：字数 + 句尾标点带来的停顿。 */
function weightOf(sentence) {
    const list = Array.from(sentence);
    let weight = list.filter((char) => !HARD.includes(char) && !SOFT.includes(char)).length;
    const tail = list[list.length - 1];
    if (HARD.includes(tail)) weight += 2.2;
    else if ('；;'.includes(tail)) weight += 1.4;
    else if (SOFT.includes(tail)) weight += 0.8;
    return Math.max(1, weight);
}

/** 找句间停顿（silencedetect 的中段），用来把句子边界吸到真实停顿上。 */
function readSilenceMids(file) {
    const result = run(FFMPEG, ['-hide_banner', '-i', file, '-af', 'silencedetect=noise=-42dB:d=0.06', '-f', 'null', '-']);
    const log = String(result.stderr || '');
    const starts = [...log.matchAll(/silence_start:\s*(-?[\d.]+)/g)].map((m) => Number(m[1]));
    const ends = [...log.matchAll(/silence_end:\s*(-?[\d.]+)/g)].map((m) => Number(m[1]));
    const mids = [];
    for (let i = 0; i < Math.min(starts.length, ends.length); i++) {
        if (starts[i] >= 0 && ends[i] > starts[i]) mids.push((starts[i] + ends[i]) / 2);
    }
    return mids;
}

/** 音频包络：8000Hz 单声道 PCM 分桶算 RMS，够画波形又不占内存。 */
function readPeaks(file, buckets = 48) {
    const result = run(FFMPEG, ['-v', 'error', '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], 'buffer');
    const buffer = result.stdout;
    if (!buffer || buffer.length < 4) return [];
    const samples = Math.floor(buffer.length / 2);
    const size = Math.max(1, Math.floor(samples / buckets));
    const peaks = [];
    for (let b = 0; b < buckets; b++) {
        const from = b * size;
        const to = Math.min(samples, from + size);
        if (to <= from) {
            peaks.push(0);
            continue;
        }
        let sum = 0;
        for (let i = from; i < to; i++) {
            const value = buffer.readInt16LE(i * 2) / 32768;
            sum += value * value;
        }
        peaks.push(Math.sqrt(sum / (to - from)));
    }
    const max = Math.max(...peaks, 0.0001);
    return peaks.map((value) => Math.min(1, Math.sqrt(value / max)));
}

function buildTimeline(sentences, duration, tail) {
    const weights = sentences.map(weightOf);
    const total = weights.reduce((sum, value) => sum + value, 0);
    let cursor = 0;
    const bounds = [];
    for (let i = 0; i < sentences.length - 1; i++) {
        cursor += weights[i];
        bounds.push((cursor / total) * duration);
    }
    return { bounds, weights, total };
}

function refineBounds(bounds, mids) {
    const out = bounds.slice();
    let floor = 0.2;
    for (let i = 0; i < out.length; i++) {
        const target = bounds[i];
        const room = target - (i === 0 ? 0 : out[i - 1]);
        const tolerance = Math.min(1.2, Math.max(0.55, room * 0.45));
        let best = null;
        let bestDelta = Infinity;
        for (const mid of mids) {
            if (mid <= floor + 0.08) continue;
            const delta = Math.abs(mid - target);
            if (delta < bestDelta) {
                bestDelta = delta;
                best = mid;
            }
        }
        if (best !== null && bestDelta <= tolerance) {
            out[i] = best;
            floor = best;
        } else {
            out[i] = Math.max(target, floor + 0.3);
            floor = out[i];
        }
    }
    return out;
}

async function exists(file) {
    try {
        await access(file);
        return true;
    } catch {
        return false;
    }
}

export async function buildCaption(specFile, options = {}) {
    const specPath = path.resolve(specFile);
    const root = path.dirname(specPath);
    const spec = JSON.parse((await readFile(specPath, 'utf8')).replace(/^\uFEFF/, ''));
    const text = String(spec.text || '').trim();
    if (!text) throw new Error('缺少 text（要念的稿子）');
    if (!spec.audio) throw new Error('缺少 audio（音频文件）');

    const width = Number(spec.width) || 1080;
    const height = Number(spec.height) || 1920;
    const fps = Number(options.fps || spec.fps) || 30;
    const style = spec.style === 'cinema' ? 'cinema' : 'paper';
    const tail = Number.isFinite(Number(spec.tail)) ? Number(spec.tail) : 0.45;

    // 音频搬进工程的 audio/ 目录：渲染清单只认 audio/<name>.<ext>。
    const source = path.resolve(root, spec.audio);
    if (!(await exists(source))) throw new Error(`找不到音频：${source}`);
    const ext = path.extname(source).slice(1).toLowerCase();
    if (!AUDIO_EXT.includes(ext)) throw new Error(`不支持的音频格式：.${ext}`);
    await mkdir(path.join(root, 'audio'), { recursive: true });
    const audioRel = `audio/voice.${ext}`;
    const audioAbs = path.join(root, audioRel);
    if (path.resolve(audioAbs) !== source) await copyFile(source, audioAbs);

    const audioSeconds = audioDuration(audioAbs);
    const presetTimings = Array.isArray(spec.timings)
        ? spec.timings
              .map((item) => ({ text: String(item.text || '').trim(), start: Number(item.start), end: Number(item.end) }))
              .filter((item) => item.text && Number.isFinite(item.start) && Number.isFinite(item.end) && item.end > item.start)
        : [];
    const sentences = presetTimings.length ? presetTimings.map((item) => item.text) : splitSentences(text);
    if (!sentences.length) throw new Error('稿子切不出句子');

    let mids = [];
    let duration = Number((audioSeconds + tail).toFixed(3));
    let segments;
    let htmlSentences;
    if (presetTimings.length) {
        duration = Number((Math.max(audioSeconds, presetTimings[presetTimings.length - 1].end) + tail).toFixed(3));
        htmlSentences = presetTimings.map((item, index) => ({
            text: item.text,
            start: Number(Math.max(0, item.start).toFixed(3)),
            end: index === presetTimings.length - 1 ? duration : Number(Math.max(item.start + 1 / 30, item.end).toFixed(3)),
        }));
        // film-metadata.mjs 要求 studio.json 的 segments 首尾严丝合缝，把句间停顿的中点当分界
        const bounds = presetTimings.slice(0, -1).map((item, index) => {
            const next = presetTimings[index + 1];
            return Number(((item.end + Math.max(item.end, next.start)) / 2).toFixed(3));
        });
        const starts = [0, ...bounds];
        segments = presetTimings.map((item, index) => {
            const start = Number(starts[index].toFixed(3));
            const end = index === presetTimings.length - 1 ? duration : Number(Math.max(start + 1 / 30, starts[index + 1]).toFixed(3));
            return {
                id: `${String(index + 1).padStart(2, '0')}-s${String(index + 1).padStart(2, '0')}`,
                name: Array.from(item.text).slice(0, 8).join(''),
                start,
                end,
            };
        });
        segments[segments.length - 1].end = duration;
    } else {
        const { bounds } = buildTimeline(sentences, audioSeconds, tail);
        mids = readSilenceMids(audioAbs);
        const snapped = mids.length >= sentences.length - 1 ? refineBounds(bounds, mids) : bounds;
        const starts = [0, ...snapped];
        segments = sentences.map((sentence, index) => {
            const start = Number(starts[index].toFixed(3));
            const end = index === sentences.length - 1 ? duration : Number(starts[index + 1].toFixed(3));
            return {
                id: `${String(index + 1).padStart(2, '0')}-s${String(index + 1).padStart(2, '0')}`,
                name: Array.from(sentence).slice(0, 8).join(''),
                start,
                end: Math.max(end, start + 1 / 30),
            };
        });
        segments[segments.length - 1].end = duration;
        htmlSentences = segments.map((segment, index) => ({ text: sentences[index], start: segment.start, end: segment.end }));
    }

    const peaks = readPeaks(audioAbs);

    // 字体 17.9MB，每个工程复制一份太浪费；优先硬链接，失败再复制。
    await mkdir(path.join(root, 'fonts'), { recursive: true });
    for (const font of ['NotoSansSC.otf', 'JetBrainsMono.otf']) {
        const source = path.join(repository, 'assets/fonts', font);
        const target = path.join(root, 'fonts', font);
        if (await exists(target)) continue;
        try {
            await link(source, target);
        } catch {
            await copyFile(source, target);
        }
    }

    const html = buildSceneHtml({
        sentences: htmlSentences,
        peaks,
        duration,
        style,
        kicker: spec.kicker || '灵境画布 · 口播',
        brand: spec.brand || '灵境画布',
        width,
        height,
        fps,
    });
    await writeFile(path.join(root, 'index.html'), html);

    await writeFile(
        path.join(root, 'studio.json'),
        JSON.stringify(
            {
                template: 'caption',
                title: spec.title || '口播字幕片',
                width,
                height,
                fps,
                duration,
                segments,
                audio: [{ name: 'voice', path: audioRel, volume: 1 }],
            },
            null,
            2,
        ) + '\n',
    );

    const output = path.resolve(options.out || path.join(repository, 'renders', `${path.basename(root)}.mp4`));
    console.log(`稿子 ${chars(text)} 字 / ${sentences.length} 句；音频 ${audioSeconds.toFixed(2)} 秒；${presetTimings.length ? '复用配音时间轴' : `停顿 ${mids.length} 处`}`);
    await renderFilm(root, { output, fps, draft: Boolean(options.draft), proofOnly: Boolean(options.proof), frame: options.frame });
    return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    try {
        const { values, positionals } = parseCli({ out: { type: 'string' }, fps: { type: 'string' }, draft: { type: 'boolean' }, proof: { type: 'boolean' }, frame: { type: 'string' } });
        if (values.help) console.log('用法：node scripts/caption.mjs <spec.json> [--out 成片.mp4] [--draft] [--fps 30] [--proof | --frame 秒]');
        else if (!positionals[0]) throw new Error('缺少 spec.json 路径');
        else await buildCaption(positionals[0], {
            out: values.out,
            fps: values.fps && Number(values.fps),
            draft: values.draft,
            proof: values.proof,
            frame: values.frame === undefined ? undefined : Number(values.frame),
        });
    } catch (error) {
        console.error(error.stack || error.message);
        process.exitCode ||= 1;
    }
}
