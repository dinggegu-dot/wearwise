import { describe, expect, it } from 'vitest';
import type { Garment } from '@/modules/wardrobe';
import { recommendLocally } from '@/modules/recommendation/local-smart-engine';

const now = '2026-12-18T00:00:00.000Z';

function makeGarment(overrides: Partial<Garment> & Pick<Garment, 'id' | 'name' | 'category'>): Garment {
  return {
    color: '白色',
    warmth: 'medium',
    fit: '直筒',
    styleTags: ['简约风'],
    sceneTags: ['学习', '上班'],
    styleOther: [],
    sceneOther: [],
    description: '',
    imageId: `img-${overrides.id}`,
    sourceType: 'demo',
    revision: 1,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

const wardrobe: Garment[] = [
  makeGarment({ id: 'top-1', name: '奶白棉 T 恤', category: 'top', color: '奶白', warmth: 'light', styleTags: ['简约风'], sceneTags: ['学习', '朋友聚会'] }),
  makeGarment({ id: 'top-2', name: '浅绿针织衫', category: 'top', color: '浅绿', warmth: 'medium', styleTags: ['学院风', '简约风'], sceneTags: ['学习', '上班'] }),
  makeGarment({ id: 'bot-1', name: '深蓝直筒牛仔裤', category: 'bottom', color: '深蓝', warmth: 'medium', styleTags: ['街头风'], sceneTags: ['学习', '朋友聚会', '户外'] }),
  makeGarment({ id: 'bot-2', name: '米色西装裤', category: 'bottom', color: '米色', warmth: 'medium', styleTags: ['简约风', '优雅风'], sceneTags: ['上班'] }),
  makeGarment({ id: 'coat-1', name: '橄榄绿外套', category: 'outerwear', color: '绿色', warmth: 'warm', styleTags: ['复古风'], sceneTags: ['上班', '户外'] }),
  makeGarment({ id: 'dress-1', name: '浅米连衣裙', category: 'dress', color: '浅米', warmth: 'medium', styleTags: ['甜美风', '优雅风'], sceneTags: ['约会', '朋友聚会'] }),
  makeGarment({ id: 'shoe-1', name: '白色运动鞋', category: 'shoes', color: '白色', warmth: 'light', styleTags: ['运动休闲风'], sceneTags: ['运动健身', '户外'] }),
  makeGarment({ id: 'shoe-2', name: '深棕乐福鞋', category: 'shoes', color: '深棕', warmth: 'medium', styleTags: ['学院风', '优雅风'], sceneTags: ['上班'] })
];

describe('免 Key 本地智能搭配引擎', () => {
  it('寒冷天气（<15°C）自动包含外套并产出中文理由', () => {
    const result = recommendLocally({
      wardrobe,
      conditions: {
        weather: {
          city: '北京',
          date: '2026-12-18',
          weatherCode: 0,
          temperature: 6,
          apparentTemperature: 4,
          temperatureMin: 1,
          temperatureMax: 9,
          source: 'open-meteo',
          usedFields: ['temperature', 'apparentTemperature']
        },
        scene: { selected: '上班', custom: '' }
      }
    });

    expect(result.garmentIds).toContain('coat-1');
    expect(result.knowledgeVersion).toBe('local-smart-v1');
    expect(result.reason).toContain('北京');
  });

  it('指定单件替换严格冻结其余单品，仅替换目标品类', () => {
    const result = recommendLocally({
      wardrobe,
      conditions: {
        scene: { selected: '上班', custom: '需要方便步行' }
      },
      operation: {
        kind: 'swap-item',
        currentGarmentIds: ['top-2', 'bot-2', 'shoe-2'],
        targetGarmentId: 'shoe-2',
        targetCategory: 'shoes'
      }
    });

    expect(result.garmentIds).toEqual(['top-2', 'bot-2', 'shoe-1']);
    expect(result.reason).toContain('白色运动鞋');
  });

  it('整套更换（swap-outfit）返回与当前组合不同的合法套装', () => {
    const first = recommendLocally({
      wardrobe,
      conditions: {
        preference: { text: '', imageIds: [], styleTags: ['简约风'] },
        scene: { selected: '学习', custom: '' }
      }
    });

    const swapped = recommendLocally({
      wardrobe,
      conditions: {
        preference: { text: '', imageIds: [], styleTags: ['简约风'] },
        scene: { selected: '学习', custom: '' }
      },
      operation: {
        kind: 'swap-outfit',
        currentGarmentIds: first.garmentIds
      }
    });

    expect([...swapped.garmentIds].sort().join('|')).not.toBe([...first.garmentIds].sort().join('|'));
  });

  it('反馈重搭（feedback-swap）响应舒适步行偏好并切换组合', () => {
    const result = recommendLocally({
      wardrobe,
      conditions: {
        feedback: [{ choice: 'dislike', reason: '想换一双更方便步行的运动鞋' }]
      },
      operation: {
        kind: 'feedback-swap',
        currentGarmentIds: ['top-2', 'bot-2', 'shoe-2']
      }
    });

    expect(result.garmentIds).toContain('shoe-1');
    expect([...result.garmentIds].sort().join('|')).not.toBe(['top-2', 'bot-2', 'shoe-2'].sort().join('|'));
    expect(result.reason).toContain('方便步行');
  });
});
