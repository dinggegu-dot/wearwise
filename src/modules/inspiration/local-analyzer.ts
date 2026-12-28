/** 免 Key 模式只判断图片色调，不从像素推断场景、版型或用户态度。 */
import type { InspirationInput, InspirationTag } from '@/modules/inspiration';
import { findDemoInspiration } from '@/modules/demo';
import { sampleImageRGB } from '@/modules/media/sample-image';

interface ColorProfile {
  paletteLabel: string;
  tonePhrase: string;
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
      tonePhrase: '清爽克制的浅色中性配色',
    };
  }
  if (saturation < 0.22 && brightness <= 0.42) {
    return {
      paletteLabel: '沉稳深色系',
      tonePhrase: '沉稳显质感的深色系组合',
    };
  }
  if (warmBias > 16) {
    return {
      paletteLabel: '温润大地中性色',
      tonePhrase: '温润柔和的大地与中性色',
    };
  }
  return {
    paletteLabel: '低饱和冷调配色',
    tonePhrase: '清爽耐看的低饱和冷色调',
  };
}

/**
 * 对任意上传图片做本地免 Key 分析（含示例灵感快捷预设）。
 */
export async function analyzeInspirationLocally(
  file: File | Blob,
  signal?: AbortSignal,
  allowPresets = false
): Promise<InspirationInput> {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  const matchedSample = allowPresets && findDemoInspiration(file);
  if (matchedSample) {
    return {
      name: matchedSample.preset.name,
      tags: matchedSample.preset.tags.map(t => ({ ...t })),
      analysis: matchedSample.preset.analysis
    };
  }

  const profile = classifyPixels(...await sampleImageRGB(file));
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');

  const tags: InspirationTag[] = [{ text:profile.paletteLabel, kind:'color' }];
  return {
    name:profile.paletteLabel + '参考',
    tags,
    analysis:'图片整体偏' + profile.tonePhrase + '。取色包含背景，衣物颜色请对照原图确认。'
  };
}
