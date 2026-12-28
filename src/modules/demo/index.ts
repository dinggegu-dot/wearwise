import type { Category, Garment, Media } from '@/modules/wardrobe';
import type { Inspiration, InspirationInput } from '@/modules/inspiration';
import { summarizeInspirations } from '@/modules/inspiration/summaries';
import type { Preference } from '@/modules/preferences';
import type { RecognitionCandidate } from '@/modules/recognition';
import type { GarmentSnapshot, HomeState, OutfitResult } from '@/modules/session/schema';
import type { WearDay } from '@/modules/wear-log';
import { shiftDate } from '@/modules/wear-log/analysis';
import { beijingDate } from '@/shared/domain/beijing-date';
import type { SceneTag, StyleTag } from '@/shared/domain/tags';

export const DEMO_GARMENT_COUNT = 12;
export const OPENING_OUTFIT = ['shirt-white', 'pants-lightgrey', 'sneakers-white'] as const;

export const campaign: Record<string,string> = {
  'spring-1':'17_look_casual','autumn-1':'16_look_business','winter-1':'18_look_date'
};

export function demoAssetUrl(subpath: string) {
  const base = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages' ? '/wearwise/demo/catalog' : '/demo/catalog';
  return `${base}/${subpath.replace(/^\/+/, '')}`;
}

/**
 * 极简线稿占位图：用于手动添加的衣物或暂时加载失败的示例素材。
 */
export function illustration(category: string, color: string) {
  const fill: Record<string, string> = {
    白色: '#ffffff', 纯白: '#ffffff', 米白: '#f7f4ec', 米白色: '#f7f4ec', 奶白: '#f4efe4',
    燕麦色: '#ddd4c4', 卡其色: '#c8b699', 浅灰色: '#d8dad7', 深灰色: '#595d62',
    浅蓝色: '#b2c7db', 中蓝色: '#5a7899', 藏青色: '#2f3d52', 深蓝: '#3b4e63',
    黑色: '#2e3134', 中棕色: '#7d563c', 深棕: '#6a4b38', 绿色: '#7f9178', 浅绿: '#b6c5a8', 米色: '#d9ccb8', 浅米: '#e4dac9'
  };
  const shapes: Record<string, string> = {
    top: 'M72 64 L104 49 Q120 66 136 49 L168 64 L190 98 L166 111 L156 96 L156 176 L84 176 L84 96 L74 111 L50 98 Z',
    outerwear: 'M70 62 L104 46 L120 74 L136 46 L170 62 L192 104 L166 114 L158 98 L158 184 L82 184 L82 98 L74 114 L48 104 Z',
    bottom: 'M84 52 L156 52 L152 114 L162 184 L128 184 L120 118 L112 184 L78 184 L88 114 Z',
    dress: 'M104 48 Q120 66 136 48 L156 66 L149 105 L176 182 L64 182 L91 105 L84 66 Z',
    shoes: 'M48 144 Q76 144 86 114 L112 114 Q120 134 140 140 L150 156 Q152 170 138 170 L56 170 Q42 168 48 144 M128 134 Q148 134 156 110 L178 110 Q186 130 202 136 L210 150 Q212 164 198 164 L150 164'
  };
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240"><rect width="240" height="240" rx="16" fill="#faf9f5"/><path d="${shapes[category] || shapes.top}" fill="${fill[color] || '#e3e1d8'}" stroke="#74826f" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  return new Blob([svg], { type: 'image/svg+xml' });
}

export interface DemoGarmentSpec {
  readonly slug: string;
  readonly name: string;
  readonly category: Category;
  readonly color: string;
  readonly warmth: Garment['warmth'];
  readonly fit: string;
  readonly material: string;
  readonly styleTags: readonly StyleTag[];
  readonly sceneTags: readonly SceneTag[];
  readonly description: string;
  readonly assetPath: string;
}

/**
 * WearWise 四季男装示例衣橱，12 件白底单品。
 * 低饱和中性色基底 + 牛仔蓝提亮，可组合出百余套不撞色日常与通勤搭配。
 */
export const DEMO_CATALOG: readonly DemoGarmentSpec[] = [
  {
    slug: 'shirt-white',
    name: '白色棉质衬衫',
    category: 'top',
    color: '白色',
    warmth: 'light',
    fit: '常规',
    material: '精梳棉',
    styleTags: ['简约风', '学院风'],
    sceneTags: ['上班', '学习'],
    description: '精梳纯棉尖领长袖衬衫，挺括胸袋与洁净门襟，适合课堂汇报、通勤与西装叠穿。',
    assetPath: 'wardrobe/01_shirt_white.jpg'
  },
  {
    slug: 'tshirt-offwhite',
    name: '米白色圆领 T 恤',
    category: 'top',
    color: '米白色',
    warmth: 'light',
    fit: '常规',
    material: '纯棉',
    styleTags: ['简约风', '运动休闲风'],
    sceneTags: ['学习', '朋友聚会'],
    description: '柔和暖调米白纯棉圆领 T 恤，轻盈透气，单穿或作为牛仔夹克内搭都干净自然。',
    assetPath: 'wardrobe/05_tshirt_offwhite.jpg'
  },
  {
    slug: 'sweater-oatmeal',
    name: '燕麦色针织毛衣',
    category: 'top',
    color: '燕麦色',
    warmth: 'medium',
    fit: '宽松',
    material: '不确定',
    styleTags: ['简约风', '复古风'],
    sceneTags: ['学习', '约会', '朋友聚会'],
    description: '套头圆领细密针织毛衣，罗纹领口与下摆收边自然，温润燕麦色调适配秋日风衣叠穿。',
    assetPath: 'wardrobe/09_sweater_oatmeal.jpg'
  },
  {
    slug: 'blazer-navy',
    name: '藏青色西装外套',
    category: 'outerwear',
    color: '藏青色',
    warmth: 'medium',
    fit: '常规',
    material: '精纺羊毛',
    styleTags: ['优雅风', '简约风'],
    sceneTags: ['上班', '约会'],
    description: '单排两粒扣精纺藏青西装外套，利落肩线兼顾正式场合与微凉早晚通勤。',
    assetPath: 'wardrobe/02_blazer_navy.jpg'
  },
  {
    slug: 'jacket-denim',
    name: '水洗牛仔夹克',
    category: 'outerwear',
    color: '中蓝色',
    warmth: 'medium',
    fit: '常规',
    material: '纯棉牛仔',
    styleTags: ['街头风', '复古风'],
    sceneTags: ['朋友聚会', '户外', '学习'],
    description: '经典中蓝水洗丹宁夹克，恰到好处地为低饱和中性色内搭提亮，耐穿松弛。',
    assetPath: 'wardrobe/06_jacket_denim.jpg'
  },
  {
    slug: 'trench-khaki',
    name: '卡其色中长风衣',
    category: 'outerwear',
    color: '卡其色',
    warmth: 'warm',
    fit: '宽松',
    material: '棉混纺',
    styleTags: ['简约风', '优雅风', '复古风'],
    sceneTags: ['上班', '约会', '户外'],
    description: '沙卡其双排扣翻领中长风衣，配腰带与肩章细节，垂坠利落、防风百搭。',
    assetPath: 'wardrobe/10_trench_khaki.jpg'
  },
  {
    slug: 'trousers-charcoal',
    name: '深灰色直筒西裤',
    category: 'bottom',
    color: '深灰色',
    warmth: 'medium',
    fit: '直筒',
    material: '精纺羊毛',
    styleTags: ['简约风', '优雅风'],
    sceneTags: ['上班', '学习'],
    description: '深灰垂坠直筒西裤，修饰腿型同时保留活动余量，适合搭配白衬衫或燕麦毛衣。',
    assetPath: 'wardrobe/03_trousers_charcoal.jpg'
  },
  {
    slug: 'jeans-lightblue',
    name: '浅蓝色直筒牛仔裤',
    category: 'bottom',
    color: '浅蓝色',
    warmth: 'medium',
    fit: '直筒',
    material: '纯棉牛仔',
    styleTags: ['街头风', '运动休闲风'],
    sceneTags: ['学习', '朋友聚会', '户外'],
    description: '水洗浅蓝直筒牛仔裤，版型松弛自然，课后散步与咖啡馆聚会都很自在。',
    assetPath: 'wardrobe/07_jeans_lightblue.jpg'
  },
  {
    slug: 'pants-lightgrey',
    name: '浅灰色直筒休闲裤',
    category: 'bottom',
    color: '浅灰色',
    warmth: 'light',
    fit: '直筒',
    material: '纯棉',
    styleTags: ['简约风', '学院风'],
    sceneTags: ['学习', '上班', '朋友聚会'],
    description: '柔和浅灰纯棉直筒休闲裤，低饱和度高包容度，轻松衔接衬衫、T 恤与针织衫。',
    assetPath: 'wardrobe/11_pants_lightgrey.jpg'
  },
  {
    slug: 'loafers-black',
    name: '黑色马衔扣乐福鞋',
    category: 'shoes',
    color: '黑色',
    warmth: 'medium',
    fit: '常规',
    material: '光面牛皮',
    styleTags: ['学院风', '优雅风'],
    sceneTags: ['上班', '学习', '约会'],
    description: '经典光面牛皮马衔扣乐福鞋，一脚蹬便捷利落，一秒提升整套正式感。',
    assetPath: 'wardrobe/04_loafers_black.jpg'
  },
  {
    slug: 'sneakers-white',
    name: '低帮小白鞋',
    category: 'shoes',
    color: '白色',
    warmth: 'light',
    fit: '常规',
    material: '皮革',
    styleTags: ['运动休闲风', '简约风'],
    sceneTags: ['学习', '朋友聚会', '户外'],
    description: '极简纯白低帮皮革板鞋，轻便舒适适合长时间步行，与直筒裤和牛仔裤自然贴合。',
    assetPath: 'wardrobe/08_sneakers_white.jpg'
  },
  {
    slug: 'derby-brown',
    name: '棕色系带德比鞋',
    category: 'shoes',
    color: '中棕色',
    warmth: 'medium',
    fit: '常规',
    material: '光面牛皮',
    styleTags: ['复古风', '优雅风'],
    sceneTags: ['约会', '上班'],
    description: '温润中棕牛皮系带德比鞋，与卡其风衣、燕麦针织形成自然大地色呼应。',
    assetPath: 'wardrobe/12_derby_brown.jpg'
  }
];

export interface DemoRawGarmentSample {
  readonly id: string;
  readonly filename: string;
  readonly label: string;
  readonly challenge: string;
  readonly rawPath: string;
  readonly cutoutPath: string;
  readonly candidate: Omit<RecognitionCandidate, 'candidateId'>;
}

/**
 * 3 张未抠图真实场景实拍样本：支持在在线演示版「添加衣物」弹窗中一键体验
 * “生活原照 → 纯净白底抠图对照 → AI 结构化标签与诚实判断说明”全链路。
 */
export const DEMO_RAW_GARMENT_SAMPLES: readonly DemoRawGarmentSample[] = [
  {
    id: 'raw-sweater',
    filename: 'wearwise-sample-raw-sweater.jpg',
    label: '床上的燕麦毛衣',
    challenge: '自然侧光 + 枕头床单背景',
    rawPath: 'raw/13_raw_sweater_on_bed.jpg',
    cutoutPath: 'wardrobe/09_sweater_oatmeal.jpg',
    candidate: {
      name: '米色圆领长袖针织毛衣',
      category: 'top',
      color: '燕麦色',
      fit: '宽松',
      warmth: 'medium',
      material: '不确定',
      styleTags: ['中性风', '简约风'],
      sceneTags: ['学习', '约会', '朋友聚会'],
      styleOther: [],
      sceneOther: [],
      description: '套头款圆领长袖针织毛衣，领口、袖口与下摆均为罗纹收边，衣身直筒微宽松轮廓，表面有细密针织肌理，纯色无图案。',
      warnings: [
        '材质无法仅凭床面自然光照片确认纱线成分，已诚实标注为「不确定」，避免编造面料。',
        '已自动剥离灰色床单褶皱、枕头与侧光投影，保留真实燕麦色温与罗纹织理。',
        '已确认画面主体为单件圆领针织上衣，未将背景织物误判为衣物结构。'
      ]
    }
  },
  {
    id: 'raw-shirt',
    filename: 'wearwise-sample-raw-shirt.jpg',
    label: '衣架上的白衬衫',
    challenge: '偏黄顶灯 + 木衣架与阴影',
    rawPath: 'raw/14_raw_shirt_on_hanger.jpg',
    cutoutPath: 'wardrobe/01_shirt_white.jpg',
    candidate: {
      name: '白色棉质长袖衬衫',
      category: 'top',
      color: '白色',
      fit: '常规',
      warmth: 'light',
      material: '精梳棉',
      styleTags: ['简约风', '学院风'],
      sceneTags: ['上班', '学习'],
      styleOther: [],
      sceneOther: [],
      description: '经典尖领单胸袋长袖纯白衬衫，门襟平整挺括，适合课堂汇报、通勤与西装叠穿。',
      warnings: [
        '已自动校正暖黄室内顶灯造成的白平衡偏移，还原纯白棉布本色。',
        '已移除木质衣架、墙面不对称投影与周边杂物，保留完整领口与袖口轮廓。',
        '依据织纹挺括度初判为精梳棉，如含化纤混纺可在右侧直接修改。'
      ]
    }
  },
  {
    id: 'raw-trench',
    filename: 'wearwise-sample-raw-trench.jpg',
    label: '椅背上的卡其风衣',
    challenge: '椅背遮挡 + 窗边光斑',
    rawPath: 'raw/15_raw_trench_on_chair.jpg',
    cutoutPath: 'wardrobe/10_trench_khaki.jpg',
    candidate: {
      name: '卡其色双排扣中长风衣',
      category: 'outerwear',
      color: '卡其色',
      fit: '宽松',
      warmth: 'warm',
      material: '棉混纺',
      styleTags: ['简约风', '优雅风', '复古风'],
      sceneTags: ['上班', '约会', '户外'],
      styleOther: [],
      sceneOther: [],
      description: '双排扣翻领沙卡其色中长风衣，附同色系腰带、肩章与盖袋，版型宽松适合秋冬温差叠穿。',
      warnings: [
        '已从木质椅背遮挡与局部高光斑中分离外套主体，补全对称正视平铺形态。',
        '归入「外套」分类以在温差偏大或叠穿需求下参与推荐。',
        '沙卡其色在不同光线下易显深浅差异，已保持低饱和中性色基准。'
      ]
    }
  }
];

// 只有从内置示例按钮取回的文件使用预设，同名上传仍走普通图片流程。
const demoFiles = new WeakMap<Blob, DemoRawGarmentSample | DemoInspirationSample>();

export function createDemoFile(sample: DemoRawGarmentSample | DemoInspirationSample, blob: Blob): File {
  const file = new File([blob], sample.filename, { type: blob.type || 'image/jpeg' });
  demoFiles.set(file, sample);
  return file;
}

export function findDemoRawSample(file: File) {
  const sample = demoFiles.get(file);
  return sample && 'candidate' in sample ? sample : undefined;
}

export function findDemoInspiration(file: Blob) {
  const sample = demoFiles.get(file);
  return sample && 'preset' in sample ? sample : undefined;
}

export interface DemoInspirationSample {
  readonly id: string;
  readonly filename: string;
  readonly label: string;
  readonly assetPath: string;
  readonly preset: InspirationInput;
}

/**
 * 3 套同一模特在不同场合的实拍穿搭参考：
 * 第 1 套预置在灵感库中演示三源记忆联动，另 2 套供「试玩示例灵感」实时拆解入库。
 */
export const DEMO_INSPIRATION_SAMPLES: readonly DemoInspirationSample[] = [
  {
    id: 'insp-date-cafe',
    filename: 'wearwise-sample-inspiration-cafe.jpg',
    label: '秋日咖啡馆风衣叠穿',
    assetPath: 'refs/18_look_date.jpg',
    preset: {
      name: '秋日都市漫步：卡其风衣 × 燕麦针织',
      tags: [
        { text: '暖中性色', kind: 'color' },
        { text: '简约风', kind: 'style' },
        { text: '松弛直筒', kind: 'fit' },
        { text: '风衣叠穿针织', kind: 'layering' },
        { text: '秋日咖啡馆', kind: 'scene' }
      ],
      analysis:
        '整体以卡其、燕麦与柔和浅灰构成温润的低饱和度中性色阶，中长风衣与圆领针织衫拉开纵向层次，配浅灰直筒裤与棕色皮鞋收束质感。我喜欢温润的中性色。我喜欢轻松的叠穿。'
    }
  },
  {
    id: 'insp-business-office',
    filename: 'wearwise-sample-inspiration-business.jpg',
    label: '清晨写字楼商务通勤',
    assetPath: 'refs/16_look_business.jpg',
    preset: {
      name: '清晨写字楼：藏青西装 × 白衬衫利落通勤',
      tags: [
        { text: '藏青深灰白', kind: 'color' },
        { text: '优雅风', kind: 'style' },
        { text: '利落直筒', kind: 'fit' },
        { text: '西装叠穿衬衫', kind: 'layering' },
        { text: '商务通勤', kind: 'scene' }
      ],
      analysis:
        '藏青西装外套叠穿纯白衬衫，下身衔接深灰垂坠直筒西裤与黑色马衔扣乐福鞋，明暗反差克制干练，适合正式会议与汇报。我喜欢干净克制的通勤配色。我喜欢垂坠利落的直筒西裤。'
    }
  },
  {
    id: 'insp-casual-street',
    filename: 'wearwise-sample-inspiration-casual.jpg',
    label: '梧桐街区牛仔休闲',
    assetPath: 'refs/17_look_casual.jpg',
    preset: {
      name: '梧桐街区：水洗牛仔 × 米白松弛叠穿',
      tags: [
        { text: '牛仔蓝配米白', kind: 'color' },
        { text: '复古风', kind: 'style' },
        { text: '微宽松直筒', kind: 'fit' },
        { text: '短外套提比例', kind: 'layering' },
        { text: '周末漫步', kind: 'scene' }
      ],
      analysis:
        '中蓝水洗牛仔夹克内搭米白纯棉 T 恤，搭配浅蓝直筒牛仔裤与低帮小白鞋，通过同色系丹宁深浅过渡保持清爽耐看。我喜欢清爽的丹宁提亮。我喜欢轻便适合步行的平底鞋。'
    }
  }
];

export async function loadDemoAssetBlob(relativePath: string, fallbackCategory = 'top', fallbackColor = '白色'): Promise<Blob> {
  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    try {
      const file = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages'
        ? relativePath.replace(/^refs\//, 'refs/sample-') : relativePath;
      const response = await fetch(demoAssetUrl(file), {signal:AbortSignal.timeout(8000)});
      if (response.ok) {
        const blob = await response.blob();
        if (blob.size > 0 && blob.type === 'image/jpeg') return blob;
      }
    } catch {
      // 网络受限或测试拦截时回退至极简线稿，保证初始化不阻断。
    }
  }
  return illustration(fallbackCategory, fallbackColor);
}

export interface DemoSeedPayload {
  garments: { garment: Garment; media: Media }[];
  inspirations?: { inspiration: Inspiration; media: Media }[];
  preferences?: Preference[];
  homeResult?: OutfitResult;
  homeState?: HomeState;
  history?: WearDay[];
}

export interface DemoStore {
  ready?():Promise<boolean>;
  seed(payload: DemoSeedPayload, reset: boolean): Promise<void>;
}

function toSnapshot(garment: Garment): GarmentSnapshot {
  return {
    id: garment.id,
    name: garment.name,
    category: garment.category,
    color: garment.color,
    fit: garment.fit,
    warmth: garment.warmth,
    ...(garment.material ? { material: garment.material } : {}),
    styleTags: [...garment.styleTags],
    sceneTags: [...garment.sceneTags],
    imageId: garment.imageId
  };
}

export class DemoService {
  constructor(private readonly store: DemoStore) {}

  async seed(reset = false) {
    // 当前版本的原始素材齐备时，直接使用本机衣橱。旧库或离线线稿仍走事务内的增量修复。
    if (!reset && await this.store.ready?.()) return;
    const now = new Date().toISOString();
    const today = beijingDate(now);

    // 在事务外拉取图片。示例历史覆盖过去两个月，绝不生成今天或昨天的记录。
    const [garmentBlobs, inspBlob] = await Promise.all([
      Promise.all(DEMO_CATALOG.map(item => loadDemoAssetBlob(item.assetPath, item.category, item.color))),
      loadDemoAssetBlob(DEMO_INSPIRATION_SAMPLES[0].assetPath, 'outerwear', '卡其色')
    ]);

    const garments = DEMO_CATALOG.map((item, index) => {
      const id = crypto.randomUUID();
      const imageId = crypto.randomUUID();
      const garment: Garment = {
        id,
        name: item.name,
        category: item.category,
        color: item.color,
        warmth: item.warmth,
        fit: item.fit,
        material: item.material,
        styleTags: [...item.styleTags],
        sceneTags: [...item.sceneTags],
        styleOther: [],
        sceneOther: [],
        description: item.description,
        imageId,
        sourceType: 'demo',
        revision: 1,
        createdAt: new Date(Date.parse(now) - 75 * 86400000).toISOString(),
        updatedAt: now
      };
      return { garment, media: { id: imageId, blob: garmentBlobs[index] }, slug: item.slug };
    });

    const bySlug = new Map(garments.map(entry => [entry.slug, entry.garment]));
    const history:WearDay[] = ([
      [2,'shirt-white','pants-lightgrey','sneakers-white'],
      [4,'tshirt-offwhite','jeans-lightblue','sneakers-white'],
      [7,'shirt-white','blazer-navy','trousers-charcoal','loafers-black'],
      [10,'shirt-white','pants-lightgrey','sneakers-white'],
      [12,'sweater-oatmeal','trousers-charcoal','loafers-black'],
      [17,'tshirt-offwhite','jeans-lightblue','sneakers-white'],
      [22,'shirt-white','blazer-navy','pants-lightgrey','loafers-black'],
      [27,'sweater-oatmeal','jeans-lightblue','sneakers-white'],
      [36,'shirt-white','trench-khaki','trousers-charcoal','loafers-black'],
      [45,'sweater-oatmeal','trousers-charcoal','derby-brown'],
      [52,'tshirt-offwhite','jacket-denim','jeans-lightblue','sneakers-white']
    ] as [number,...string[]][]).map(([offset,...slugs]) => {
      const snapshots = slugs.map(slug => toSnapshot(bySlug.get(slug)!));
      return {
        id:'sample-'+crypto.randomUUID(), date:shiftDate(today,-offset), status:'worn', revision:1,
        updatedAt:new Date(Date.parse(now) - offset * 86400000).toISOString(),
        choice:{resultId:crypto.randomUUID(),garmentIds:snapshots.map(g=>g.id),snapshots}
      };
    });
    const [shirt, pants, sneakers] = OPENING_OUTFIT.map(slug => bySlug.get(slug)!);

    // 2. 预置 1 条真实穿搭灵感（与「我的偏好 → 灵感归纳」建立真实 sourceIds 联动）。
    const inspSample = DEMO_INSPIRATION_SAMPLES[0];
    const inspirationId = crypto.randomUUID();
    const inspirationImageId = crypto.randomUUID();
    const seededInspiration: Inspiration = {
      id: inspirationId,
      imageId: inspirationImageId,
      name: inspSample.preset.name,
      tags: inspSample.preset.tags.map(tag => ({ ...tag })),
      analysis: inspSample.preset.analysis,
      revision: 1,
      createdAt: now,
      updatedAt: now
    };

    // 3. 预置三源长期审美记忆：明确偏好 + 灵感归纳 + 带真实搭配快照的永久反馈。
    const homeResultId = crypto.randomUUID();
    const homeGarments = [shirt, pants, sneakers];
    const homeSnapshots = homeGarments.map(toSnapshot);

    const inspirationSummaries = summarizeInspirations([seededInspiration]).map(
      (candidate): Preference => ({
        id: crypto.randomUUID(),
        group: 'inspiration',
        content: candidate.content,
        state: 'active',
        userEdited: false,
        inspiration: { key: candidate.key, sourceIds: [...candidate.sourceIds] },
        revision: 1,
        createdAt: now,
        updatedAt: now
      })
    );

    const explicitPreference: Preference = {
      id: crypto.randomUUID(),
      group: 'explicit',
      content: '喜欢直筒版型裤装，偏好低饱和度中性配色',
      state: 'active',
      userEdited: true,
      revision: 1,
      createdAt: now,
      updatedAt: now
    };

    const permanentFeedback: Preference = {
      id: crypto.randomUUID(),
      group: 'feedback',
      content: '配色干净克制，上身利落又方便全天步行',
      state: 'active',
      userEdited: false,
      feedback: {
        choice: 'like',
        outfit: {
          resultId: homeResultId,
          garmentIds: homeGarments.map(g => g.id),
          snapshots: homeSnapshots
        }
      },
      revision: 1,
      createdAt: now,
      updatedAt: now
    };

    // 4. 预置首页「今日穿搭」，首访即见真实实拍白底平铺与可解释依据，可直接体验「换掉这件」和「换一套」。
    const [, month, day] = today.split('-').map(Number);
    const homeResult: OutfitResult = {
      id: homeResultId,
      surface: 'home',
      roundId: null,
      garmentIds: homeGarments.map(g => g.id),
      snapshots: homeSnapshots,
      flatLay: [
        { garmentId: shirt.id, slot: 'top', layer: 2 },
        { garmentId: pants.id, slot: 'bottom', layer: 1 },
        { garmentId: sneakers.id, slot: 'shoes', layer: 0 }
      ],
      reason:
        '衬衫袖口卷到小臂，浅灰长裤刚好搭在鞋面。深圳示例体感 21°C，傍晚起风时可以加一件卡其风衣。',
      basis: {
        label: `深圳 · ${month}月${day}日天气 · 长期偏好`,
        memory: true,
        weather: {
          city: '深圳',
          date: today,
          weatherCode: 2,
          temperature: 22,
          apparentTemperature: 21,
          temperatureMin: 19,
          temperatureMax: 25,
          source: 'example',
          usedFields: ['apparentTemperature', 'temperatureMin', 'temperatureMax']
        },
        preference: false,
        scene: null,
        knowledgeVersion: 'local-smart-v2'
      },
      createdAt: now
    };

    const homeState: HomeState = {
      currentResultId: homeResultId,
      adjustments: [],
      revision: 1,
      updatedAt: now
    };

    await this.store.seed(
      {
        garments: garments.map(({ garment, media }) => ({ garment, media })),
        inspirations: [{ inspiration: seededInspiration, media: { id: inspirationImageId, blob: inspBlob } }],
        preferences: [explicitPreference, ...inspirationSummaries, permanentFeedback],
        history,
        homeResult,
        homeState
      },
      reset
    );
  }
}
