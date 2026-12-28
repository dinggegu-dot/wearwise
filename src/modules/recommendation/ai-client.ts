
import { addEvidence, type WearProfile } from '@/modules/wear-log/analysis';
import type { Garment, Category } from '@/modules/wardrobe';
import type { WeatherSnapshot, GarmentSnapshot } from '@/modules/session/schema';
import { getByokConfig, callByokRecommendation } from '@/shared/infrastructure/byok-openrouter';
import { sampleImageRGB } from '@/modules/media/sample-image';
import { checkChoiceLimits, planChoices, type Selection, type WalkingNote } from './choices';
import { recommendLocally } from './local-smart-engine';

/**
 * 与 POST /api/recommendation 保持一致的条件结构。
 * 只传入本次允许 AI 使用的条件。
 */
export interface AIRecommendationConditions {
  memory?: string[];
  /** 仅限用户长期评价过的完整组合，不向模型传反馈主键或照片。 */
  outfitFeedback?: Array<{ garmentIds: string[]; choice: 'like' | 'dislike' }>;
  selection?: Selection;
  walking?: WalkingNote[];
  rotation?: WearProfile;
  referenceTones?: string[];
  weather?: WeatherSnapshot;
  preference?: {
    text: string;
    imageIds: string[];
    styleTags?: string[];
  };
  scene?: string | { selected: string | null; custom: string };
  feedback?: Array<{
    choice: 'like' | 'dislike';
    reason: string;
  }>;
}

export type AIRecommendationOperation =
  | {
      kind: 'swap-outfit';
      currentGarmentIds: string[];
    }
  | {
      kind: 'swap-item';
      currentGarmentIds: string[];
      targetGarmentId: string;
      targetCategory: Category;
      /** Frozen positions are display context, never new candidates. */
      keptGarments?: GarmentSnapshot[];
    }
  | {
      kind: 'feedback-swap';
      currentGarmentIds: string[];
    };

/** AI 推荐接口的请求参数。 */
export interface AIRecommendationInput {
  wardrobe: Garment[];
  conditions: AIRecommendationConditions;
  operation?: AIRecommendationOperation;
  seen?: string[][];
  referenceImages?: ReadonlyMap<string, Blob>;
}

/** 与第 3 轮 AI Provider 的返回结构保持一致。 */
export interface AIRecommendationResult {
  garmentIds: string[];
  reason: string;
  knowledgeVersion: string;
}

/** API 统一错误结构。 */
export interface AIRecommendationError {
  code: string;
  message: string;
  retryable: boolean;
  requestId?: string;
  status?: number;
}

export class AIRecommendationClientError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly requestId?: string,
    readonly status?: number
  ) {
    super(message);
    this.name = 'AIRecommendationClientError';
  }
}

interface APIResponse {
  ok?: boolean;
  data?: unknown;
  error?: {
    code?: string;
    message?: string;
    retryable?: boolean;
  };
  requestId?: string;
}

export type RecommendationEngine = 'device' | 'local' | 'cloud' | 'byok' | 'unknown';
export const changedEngineMessage = '推荐服务的处理方式已变化。请刷新并确认本机或云端模式后再生成。';

export interface AIRecommendationClientOptions {
  /** 发起操作时页面已向用户显示的处理方式。 */
  expectedEngine?: RecommendationEngine;
  source?: 'home' | 'recommendations';
  signal?: AbortSignal;
  fetcher?: typeof fetch;
}


function isRecommendationResult(
  value: unknown
): value is AIRecommendationResult {
  if (!value || typeof value !== 'object') return false;

  const result = value as Record<string, unknown>;

  return (
    Array.isArray(result.garmentIds) &&
    result.garmentIds.length > 0 &&
    result.garmentIds.every(
      id => typeof id === 'string' && id.length > 0
    ) &&
    new Set(result.garmentIds).size === result.garmentIds.length &&
    typeof result.reason === 'string' &&
    result.reason.trim().length > 0 && result.reason.length <= 1000 &&
    typeof result.knowledgeVersion === 'string' &&
    result.knowledgeVersion.trim().length > 0
  );
}


function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === 'AbortError'
  );
}

function tone([r, g, b]: [number, number, number]): string {
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (max < 45) return '黑色';
  if (delta / max < 0.17) return max > 195 ? '白色' : max < 90 ? '深灰色' : '灰色';
  if (r === max && g > b + delta * 0.5) return g > r * 0.85 ? '黄色' : '橙色';
  if (g === max) return b > r + delta * 0.6 ? '青色' : '绿色';
  if (Math.min(r, b) > g + delta * 0.55) return '紫色';
  return r === max ? '红色' : '蓝色';
}

// 色调单独传递，避免改变原句中固定、排除条件的边界。
async function sampledInput(input: AIRecommendationInput, signal?: AbortSignal): Promise<AIRecommendationInput> {
  const preference = input.conditions.preference;
  if (!preference?.imageIds.length) return input;
  const colors = new Set<string>();
  for (const id of preference.imageIds) {
    try {
      colors.add(tone(await sampleImageRGB(input.referenceImages!.get(id)!)));
    } catch {
      signal?.throwIfAborted();
      throw new AIRecommendationClientError('INVALID_REFERENCE_IMAGES', '无法读取参考图颜色，请更换或移除图片。', false);
    }
    signal?.throwIfAborted();
  }
  const conditions = { ...input.conditions, referenceTones:[...colors] };
  if (preference.text.trim() || preference.styleTags?.length) conditions.preference = { ...preference, imageIds:[] };
  else delete conditions.preference;
  return {
    wardrobe: input.wardrobe,
    operation: input.operation,
    seen: input.seen,
    conditions
  };
}

/**
 * 构造推荐 API 请求。
 *
 * 没有参考图时使用 JSON。
 * 有参考图时使用 multipart/form-data。
 *
 * 图片 ID 必须与本次启用的 preference.imageIds 一一对应。
 */
function buildRequest(input: AIRecommendationInput): {
  body: BodyInit;
  headers?: HeadersInit;
} {
  const imageIds = input.conditions.preference?.imageIds ?? [];
  const images = input.referenceImages ?? new Map<string, Blob>();

  if (new Set(imageIds).size !== imageIds.length) {
    throw new AIRecommendationClientError(
      'INVALID_REFERENCE_IMAGES',
      '参考图 ID 不能重复。',
      false
    );
  }

  if (images.size !== imageIds.length) {
    throw new AIRecommendationClientError(
      'INVALID_REFERENCE_IMAGES',
      '参考图与本次喜好中启用的图片 ID 不一致。',
      false
    );
  }

  for (const id of imageIds) {
    const image = images.get(id);

    if (!image) {
      throw new AIRecommendationClientError(
        'INVALID_REFERENCE_IMAGES',
        `缺少参考图：${id}`,
        false
      );
    }

    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(image.type) ||
      image.size === 0 ||
      image.size > 4 * 1024 * 1024
    ) {
      throw new AIRecommendationClientError(
        'INVALID_REFERENCE_IMAGES',
        `参考图 ${id} 的格式或大小不符合要求。`,
        false
      );
    }
  }

  const payload = {
    wardrobe: input.wardrobe,
    conditions: input.conditions,
    ...(input.seen?.length ? { seen: input.seen } : {}),
    ...(input.operation ? { operation: input.operation } : {})
  };

  // 无参考图：使用 JSON 请求。
  if (imageIds.length === 0) {
    return {
      body: JSON.stringify(payload),
      headers: {
        'Content-Type': 'application/json'
      }
    };
  }

  // 有参考图：使用 multipart/form-data。
  const form = new FormData();

  form.set('input', JSON.stringify(payload));

  for (const id of imageIds) {
    const image = images.get(id)!;

    const extension =
      image.type === 'image/jpeg'
        ? 'jpg'
        : image.type === 'image/png'
          ? 'png'
          : 'webp';

    form.append(
      `image:${id}`,
      image,
      `${id}.${extension}`
    );
  }

  // 不手动设置 Content-Type。
  // 浏览器需要自动生成 multipart boundary。
  return { body: form };
}

/**
 * 调用服务端 AI 推荐 API。
 *
 * 本模块不读取数据库、不管理 Session，
 * 也不决定长期记忆和临时条件的开关。
 * 这些职责由上层 RecommendationCoreService 负责。
 */
export async function requestAIRecommendation(
  input: AIRecommendationInput,
  options: AIRecommendationClientOptions = {}
): Promise<AIRecommendationResult> {
  options.signal?.throwIfAborted();
  checkChoiceLimits(input.wardrobe.length, input.seen?.length);
  const pages = process.env.NEXT_PUBLIC_RUNTIME_TARGET === 'pages' && !options.fetcher;
  let request = buildRequest(input);
  // 能力未知时只允许本机推荐。处理方改变时，旧页面不能把原图或偏好发给新的处理方。
  const expected = options.expectedEngine === 'cloud' ? 'cloud' : 'local';
  const enforceEngine = !options.fetcher || !!options.expectedEngine;
  const engineChanged = () => new AIRecommendationClientError('ENGINE_CHANGED',changedEngineMessage,false);
  if (!pages && enforceEngine && input.conditions.preference?.imageIds.length) {
    const capability = await (options.fetcher ?? fetch)('/api/capabilities', { signal: options.signal, cache: 'no-store' });
    if (!capability.ok) throw new AIRecommendationClientError('CAPABILITIES', '无法确认参考图处理方式，请重试。', true);
    if ((await capability.json()).recommendation?.engine !== expected) throw engineChanged();
    if (expected === 'local') {
      input = await sampledInput(input, options.signal);
      request = buildRequest(input);
    }
  }

  // 静态在线体验版（GitHub Pages）无 Node 服务端路由：
  // 默认使用免 Key 本地智能搭配引擎；若用户主动在顶部配置了自有 OpenRouter Key，则直连 OpenRouter。
  if (pages) {
    options.signal?.throwIfAborted();
    const prepared = await sampledInput(input, options.signal);
    options.signal?.throwIfAborted();
    const byok = getByokConfig();
    if (options.expectedEngine && (options.expectedEngine === 'byok') !== Boolean(byok)) throw engineChanged();
    if (byok) {
      const plan = planChoices(prepared);
      try {
        const result = await callByokRecommendation({
          ...prepared, wardrobe: plan.eligible,
          conditions: plan.modelConditions
        }, byok, options.signal);
        if (!isRecommendationResult(result)) {
          throw new AIRecommendationClientError('INVALID_API_RESPONSE', '云端模型返回格式不正确。', false);
        }
        plan.validate(result.garmentIds);
        return addEvidence(result,plan.eligible,plan.modelConditions.rotation,prepared.conditions.weather?.apparentTemperature);
      } catch (error) {
        if (isAbortError(error)) throw error;
        if (error instanceof AIRecommendationClientError) throw error;
        throw new AIRecommendationClientError(
          'BYOK_REQUEST_FAILED',
          error instanceof Error ? error.message : 'OpenRouter 推荐请求失败，请检查 Key 或切回免 Key 本地引擎。',
          true
        );
      }
    }
    return recommendLocally(prepared);
  }

  const fetcher = options.fetcher ?? fetch;
  const headers = !options.source && !enforceEngine ? request.headers : {
    ...request.headers,
    ...(options.source && { 'x-wearwise-recommendation-source': options.source }),
    ...(enforceEngine && { 'x-wearwise-recommendation-engine': expected })
  };

  let response: Response;

  try {
    response = await fetcher('/api/recommendation', {
      method: 'POST',
      headers,
      body: request.body,
      signal: options.signal
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }

    throw new AIRecommendationClientError(
      'NETWORK_ERROR',
      '无法连接推荐服务，请检查网络后重试。',
      true
    );
  }

  let result: APIResponse;

  try {
    result = await response.json() as APIResponse;
  } catch {
    throw new AIRecommendationClientError(
      'INVALID_API_RESPONSE',
      '推荐服务返回了无法解析的数据。',
      false,
      undefined,
      response.status
    );
  }

  if (!response.ok || result.ok !== true) {
    throw new AIRecommendationClientError(
      result.error?.code ?? 'AI_REQUEST_FAILED',
      result.error?.message ?? '推荐请求失败，请稍后重试。',
      result.error?.retryable ?? response.status >= 500,
      result.requestId,
      response.status
    );
  }

  if (!isRecommendationResult(result.data)) {
    throw new AIRecommendationClientError(
      'INVALID_API_RESPONSE',
      'AI 推荐结果格式不正确。',
      false,
      result.requestId,
      response.status
    );
  }

  return result.data;
}
