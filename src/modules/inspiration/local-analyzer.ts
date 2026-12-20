/**
 * 静态在线版免 Key 穿搭灵感本地分析器。
 *
 * 在浏览器内通过 Canvas 提取图片主色相、明度与饱和度特征，生成结构化的
 * 名称、分类标签与可编辑中文分析（末尾给出明确的“我喜欢……”草稿，便于用户修改后自动沉淀至「我的偏好 → 灵感归纳」）。
 */
import type { InspirationInput, InspirationTag } from '@/modules/inspiration';
import { DEMO_INSPIRATION_SAMPLES, demoAssetUrl } from '@/modules/demo';

export const SAMPLE_INSPIRATION_PATH = demoAssetUrl(DEMO_INSPIRATION_SAMPLES[0].assetPath);

export const SAMPLE_INSPIRATION_PRESET: InspirationInput = DEMO_INSPIRATION_SAMPLES[0].preset;

interface ColorProfile {
  paletteLabel: string;
  styleLabel: string;
  tonePhrase: string;
  layerPhrase: string;
}

function classifyPixels(r: number, g: number, b: number): ColorProfile {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const brightness = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
  const saturation = max === 0 ? 0 : (max - min) / max;
  const warmBias = r - b;

  if (saturation < 0.18 && brightness > 0.62) {
    return {
      paletteLabel: '清爽浅中性色',
      styleLabel: '简约风',
      tonePhrase: '清爽克制的浅色中性配色',
      layerPhrase: '干净利落的极简轮廓'
    };
  }
  if (saturation < 0.22 && brightness <= 0.42) {
    return {
      paletteLabel: '沉稳深色系',
      styleLabel: '优雅风',
      tonePhrase: '沉稳显质感的深色系组合',
      layerPhrase: '垂坠修长的单色层次'
    };
  }
  if (warmBias > 16) {
    return {
      paletteLabel: '温润大地中性色',
      styleLabel: '复古风',
      tonePhrase: '温润柔和的大地与中性色',
      layerPhrase: '自然松弛的叠穿层次'
    };
  }
  return {
    paletteLabel: '低饱和冷调配色',
    styleLabel: '学院风',
    tonePhrase: '清爽耐看的低饱和冷色调',
    layerPhrase: '明暗有序的轻盈叠穿'
  };
}

async function sampleImageProfile(file: Blob): Promise<ColorProfile> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return classifyPixels(185, 174, 158);
  }
  try {
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 24;
      canvas.height = 24;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return classifyPixels(185, 174, 158);
      ctx.drawImage(bitmap, 0, 0, 24, 24);
      const { data } = ctx.getImageData(0, 0, 24, 24);
      let r = 0, g = 0, b = 0, count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 128) continue;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        count++;
      }
      if (!count) return classifyPixels(185, 174, 158);
      return classifyPixels(r / count, g / count, b / count);
    } finally {
      bitmap.close();
    }
  } catch {
    return classifyPixels(185, 174, 158);
  }
}

/**
 * 对任意上传图片做本地免 Key 分析（含示例灵感快捷预设）。
 */
export async function analyzeInspirationLocally(
  file: File | Blob,
  signal?: AbortSignal
): Promise<InspirationInput> {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  const filename = file instanceof File ? file.name.toLowerCase() : '';
  const matchedSample = DEMO_INSPIRATION_SAMPLES.find(sample => filename.includes(sample.filename.toLowerCase()));
  if (matchedSample) {
    return {
      name: matchedSample.preset.name,
      tags: matchedSample.preset.tags.map(t => ({ ...t })),
      analysis: matchedSample.preset.analysis
    };
  }
  if (filename.includes('wearwise-sample-inspiration')) {
    return {
      name: SAMPLE_INSPIRATION_PRESET.name,
      tags: SAMPLE_INSPIRATION_PRESET.tags.map(t => ({ ...t })),
      analysis: SAMPLE_INSPIRATION_PRESET.analysis
    };
  }

  const profile = await sampleImageProfile(file);
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');

  const tags: InspirationTag[] = [
    { text: profile.paletteLabel, kind: 'color' },
    { text: profile.styleLabel, kind: 'style' },
    { text: '舒适比例', kind: 'fit' },
    { text: '层次感叠穿', kind: 'layering' },
    { text: '日常通勤', kind: 'scene' }
  ];

  return {
    name: `${profile.paletteLabel}${profile.styleLabel}参考`,
    tags,
    analysis: `基于本地色彩与明度特征识别：画面呈现${profile.tonePhrase}，搭配上偏向${profile.layerPhrase}，适合日常与通勤场景（你可直接修改为自己的判断）。我喜欢${profile.tonePhrase}。我喜欢${profile.layerPhrase}。`
  };
}
