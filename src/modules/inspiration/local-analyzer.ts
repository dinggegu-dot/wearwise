/**
 * 静态在线版免 Key 穿搭灵感本地分析器。
 *
 * 在浏览器内通过 Canvas 提取图片主色相、明度与饱和度特征，生成结构化的
 * 名称、分类标签与可编辑中文分析（末尾给出明确的“我喜欢……”草稿，便于用户修改后自动沉淀至「我的偏好 → 灵感归纳」）。
 */
import type { InspirationInput, InspirationTag } from '@/modules/inspiration';
import { findDemoInspiration } from '@/modules/demo';
import { sampleImageRGB } from '@/modules/media/sample-image';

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

/**
 * 对任意上传图片做本地免 Key 分析（含示例灵感快捷预设）。
 */
export async function analyzeInspirationLocally(
  file: File | Blob,
  signal?: AbortSignal
): Promise<InspirationInput> {
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  const matchedSample = findDemoInspiration(file);
  if (matchedSample) {
    return {
      name: matchedSample.preset.name,
      tags: matchedSample.preset.tags.map(t => ({ ...t })),
      analysis: matchedSample.preset.analysis
    };
  }

  const profile = classifyPixels(...await sampleImageRGB(file));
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
