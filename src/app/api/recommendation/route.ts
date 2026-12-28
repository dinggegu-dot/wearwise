import { profileSchema, modelRotation, addEvidence } from '@/modules/wear-log/analysis';
import { z } from 'zod';
import { AIError, aiAvailable, recommend } from '@/modules/recognition/infrastructure/ai-provider';
import {
  garmentSchema,
  isCandidate,
  categorySchema
} from '@/modules/wardrobe';
import { weatherSnapshotSchema, garmentSnapshotSchema } from '@/modules/session/schema';
import { readRecommendationKnowledge } from '@/modules/recommendation/knowledge';
import { ChoiceError, checkChoiceLimits, planChoices, selectionSchema, walkingSchema, walkingRelevant } from '@/modules/recommendation/choices';
import { recommendLocally } from '@/modules/recommendation/local-smart-engine';
import { STYLE_TAGS, SCENE_TAGS } from '@/shared/domain/tags';

export const runtime = 'nodejs';

// The caller supplies only enabled conditions. Unknown keys cannot reach the model.
const text = (max: number) => z.string().trim().min(1).max(max);

const preferenceSchema = z.object({ text: z.string().trim().max(500), imageIds: z.array(text(100)).max(6), styleTags: z.array(z.enum(STYLE_TAGS)).max(12).optional() }).strict()
  .refine(value => !!value.text || value.imageIds.length > 0 || !!value.styleTags?.length);
const selectedSceneSchema = z.object({ selected: z.enum(SCENE_TAGS).nullable(), custom: z.string().trim().max(100) }).strict();
const conditionsSchema = z.object({
  selection: selectionSchema.optional(),
  referenceTones: z.array(z.enum(['黑色','白色','深灰色','灰色','黄色','橙色','青色','绿色','紫色','红色','蓝色'])).min(1).max(6).optional(),
  walking: z.array(walkingSchema).max(200).optional(),
  rotation: profileSchema.optional(),
  memory: z.array(text(560)).max(100).optional(),
  outfitFeedback: z.array(z.object({
    garmentIds:z.array(text(100)).min(2).max(4), choice:z.enum(['like','dislike'])
  }).strict()).max(100).optional(),
  weather: weatherSnapshotSchema.optional(),
  preference: preferenceSchema.optional(),
  scene: z.union([text(100), selectedSceneSchema]).optional(),
  feedback: z.array(z.object({
  choice: z.enum(['like', 'dislike']),
  reason: z.string().trim().max(500)
}).strict()).max(30).optional(),
}).strict();

const operationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('swap-outfit'),
    currentGarmentIds: z.array(text(100)).min(1).max(8)
  }).strict(),

  z.object({
    kind: z.literal('swap-item'),
    currentGarmentIds: z.array(text(100)).min(1).max(8),
    targetGarmentId: text(100),
    targetCategory: categorySchema,
    keptGarments: z.array(garmentSnapshotSchema).max(7).optional()
  }).strict(),

  z.object({
    kind: z.literal('feedback-swap'),
    currentGarmentIds: z.array(text(100)).min(1).max(8)
  }).strict()
]);

const inputSchema = z.object({
  wardrobe: z.array(garmentSchema).min(1).max(200),
  conditions: conditionsSchema,
  operation: operationSchema.optional(),
  seen: z.array(z.array(text(100)).min(2).max(4)).max(1000).optional()
}).strict();

const MAX_INPUT = 2 * 1024 * 1024;
const MAX_BODY = 26 * 1024 * 1024;
const MAX_IMAGE = 4 * 1024 * 1024;
class InputError extends Error {}
async function readBody(request: Request): Promise<{ value: unknown; images: Map<string, File> }> {
  const contentType = request.headers.get('content-type') ?? '';
  const json = /^application\/json(?:;|$)/i.test(contentType);
  if ((!json && !contentType.startsWith('multipart/form-data;')) || !request.body) throw new InputError('推荐请求格式无效。');
  const limit = json ? MAX_INPUT : MAX_BODY;
  if (Number(request.headers.get('content-length') ?? 0) > limit) throw new InputError('推荐请求过大，请减少参考图片或精简条件。');
  const reader = request.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); throw new InputError('推荐请求过大，请减少参考图片或精简条件。'); }
    chunks.push(value);
  }
  const body = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  if (json) return { value: JSON.parse(new TextDecoder().decode(body)), images: new Map() };
  const form = await new Request(request.url, { method: 'POST', headers: { 'content-type': contentType }, body }).formData();
  const input = form.getAll('input');
  if (input.length !== 1 || typeof input[0] !== 'string' || new TextEncoder().encode(input[0]).byteLength > MAX_INPUT) throw new InputError('推荐输入格式无效。');
  const images = new Map<string, File>();
  for (const [key, value] of form) {
    if (key === 'input') continue;
    if (!key.startsWith('image:') || !(value instanceof File) || images.has(key.slice(6))) throw new InputError('推荐参考图格式无效。');
    images.set(key.slice(6), value);
  }
  return { value: JSON.parse(input[0]), images };
}
async function validImage(image: File): Promise<boolean> {
  if (image.size < 12 || image.size > MAX_IMAGE) return false;
  const b = new Uint8Array(await image.slice(0, 12).arrayBuffer());
  return image.type === 'image/jpeg' && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff
    || image.type === 'image/png' && b.slice(0, 8).every((v, i) => v === [137,80,78,71,13,10,26,10][i])
    || image.type === 'image/webp' && String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP';
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();
  const sourceHeader = request.headers.get('x-wearwise-recommendation-source');
  const source = sourceHeader === 'home' || sourceHeader === 'recommendations' ? sourceHeader : 'unknown';
  const startedAt = performance.now();
  let phaseStartedAt = startedAt;
  let phase = 'configuration';
  let operationKind = 'generate';
  let modelMs: number | undefined;
  const stage = (next: string) => { phase = next; phaseStartedAt = performance.now(); };
  const record = (code: string, detail?: string) => {
    const now = performance.now();
    console.info('[wearwise.recommendation]', {
      requestId, source, operation: operationKind, phase, code, detail,
      modelMs: phase === 'model' ? Math.round(now - phaseStartedAt) : modelMs,
      elapsedMs: Math.round(now - startedAt), phaseMs: Math.round(now - phaseStartedAt),
    });
  };
  const fail = (code: string, message: string, status: number, retryable = status === 504, detail?: string) => {
    record(code, detail);
    return Response.json({ ok: false, error: { code, message, retryable }, requestId }, { status });
  };
  const cloud = aiAvailable();
  try {
    request.signal.throwIfAborted();
    const expected = request.headers.get('x-wearwise-recommendation-engine');
    if (expected && expected !== (cloud ? 'cloud' : 'local')) {
      return fail('ENGINE_CHANGED','推荐服务的处理方式已变化。请刷新并确认本机或云端模式后再生成。',409);
    }
    stage('input');
    const { value, images } = await readBody(request);
    if (value && typeof value === 'object' && 'wardrobe' in value && Array.isArray(value.wardrobe)) {
      checkChoiceLimits(value.wardrobe.length, 'seen' in value && Array.isArray(value.seen) ? value.seen.length : 0);
    }
    const parsed = inputSchema.safeParse(value);
    if (!parsed.success) return fail('VALIDATION_ERROR', '推荐输入格式无效。', 400);
    const { wardrobe, conditions, operation } = parsed.data;
    operationKind = operation?.kind ?? 'generate';
    const ids = conditions.preference?.imageIds ?? [];
    if (new Set(ids).size !== ids.length || ids.length !== images.size || ids.some(id => !images.has(id)))
      return fail('VALIDATION_ERROR', '本次喜好参考图须与启用的图片逐一对应。', 400);
    const referenceImages = ids.map(id => images.get(id)!);
    if (!(await Promise.all(referenceImages.map(validImage))).every(Boolean))
      return fail('VALIDATION_ERROR', '参考图须为不超过 4 MB 的 JPEG、PNG 或 WebP。', 400);
    if (new Set(wardrobe.map(item => item.id)).size !== wardrobe.length || wardrobe.some(item => !isCandidate(item)))
      return fail('VALIDATION_ERROR', '推荐衣橱包含重复、已删除或暂停的衣物。', 400);
    if (conditions.walking && (!walkingRelevant(conditions) || conditions.walking.some(note => !wardrobe.some(g => g.id === note.id && g.category === 'shoes'))))
      return fail('VALIDATION_ERROR', '步行备注须与本次场景、鞋履一致。', 400);
    if (operation?.kind === 'swap-item' && operation.keptGarments) {
      const keptIds = operation.keptGarments.map(item => item.id);
      const expected = operation.currentGarmentIds.filter(id => id !== operation.targetGarmentId);
      if (!operation.currentGarmentIds.includes(operation.targetGarmentId) || new Set(keptIds).size !== keptIds.length ||
          keptIds.length !== expected.length || !expected.every(id => keptIds.includes(id))) {
        return fail('VALIDATION_ERROR', '保留位置须与当前搭配一致。', 400);
      }
    }
    request.signal.throwIfAborted();
    if (!cloud) {
      if (referenceImages.length) return fail('LOCAL_COLOR_REQUIRED', '当前为免 Key 推荐，请在设备上取色或移除参考图。', 400);
      stage('local');
      const data = recommendLocally(parsed.data);
      record('OK');
      return Response.json({ ok: true, data, requestId });
    }
    const plan = planChoices(parsed.data);
    stage('knowledge');
    let knowledge: Awaited<ReturnType<typeof readRecommendationKnowledge>>;
    try {
      knowledge = await readRecommendationKnowledge();
    } catch {
      return fail('KNOWLEDGE_UNAVAILABLE', '搭配知识文件暂时无法读取，请稍后重试。', 500, true);
    }

    // Do not send database metadata or pause history to the model.
    const modelWardrobe = plan.eligible.map(({ id, name, category, color, fit, warmth, material, styleTags, sceneTags, styleOther, sceneOther }) =>
      ({ id, name, category, color, fit, warmth, material, styleTags, sceneTags, styleOther, sceneOther }));
    const modelConditions = conditions.preference
      ? { ...plan.modelConditions, preference: { text: conditions.preference.text, styleTags: conditions.preference.styleTags ?? [], referenceImageCount: referenceImages.length } }
      : plan.modelConditions;
    stage('model');
    const result = await recommend({
      wardrobe: modelWardrobe,
      knowledge,
      conditions: {
        ...modelRotation(modelConditions,plan.eligible,conditions.weather?.apparentTemperature),
        ...(parsed.data.seen?.length && { seen: parsed.data.seen.slice(-30) })
      },
      operation: operation?.kind === 'swap-item' && operation.keptGarments ? {
        ...operation,
        keptGarments: operation.keptGarments.map(({ id, name, category, color, fit, warmth, material, styleTags, sceneTags }) =>
          ({ id, name, category, color, fit, warmth, material, styleTags, sceneTags }))
      } : operation,
      referenceImages
    }, request.signal);
    modelMs = Math.round(performance.now() - phaseStartedAt);
    stage('result');
    request.signal.throwIfAborted();
    plan.validate(result.garmentIds);
    record('OK');
    return Response.json({ ok: true, data: { ...addEvidence(result,plan.eligible,plan.modelConditions.rotation,conditions.weather?.apparentTemperature), knowledgeVersion: knowledge.version }, requestId });
  } catch (e) {
    if (request.signal.aborted) return fail('CANCELED', '推荐已取消。', 499, false);
    if (e instanceof AIError) {
      const status = e.code === 'AI_TIMEOUT' ? 504 : e.code === 'AI_UNAVAILABLE' ? 503 : 502;
      return fail(e.code, e.message, status, e.retryable, e.detail);
    }
    if (e instanceof ChoiceError) {
      if (phase === 'result') return fail('AI_INVALID_RESPONSE', e.message, 502, e.code === 'REPEAT_OUTFIT', e.code);
      return fail(e.code, e.message, 422);
    }
    if (e instanceof InputError) return fail('VALIDATION_ERROR', e.message, 400);
    if (phase === 'input') return fail('VALIDATION_ERROR', '推荐请求无效。', 400);
    return fail('INTERNAL_ERROR', '推荐服务暂时无法完成请求，请重试。', 500, true);
  }
}
