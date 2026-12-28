import { afterEach, describe, expect, it, vi } from 'vitest';
import { testGarment } from '../fixtures/recommendation';
import { requestAIRecommendation } from '@/modules/recommendation/ai-client';

const wardrobe = [
  testGarment('red', { color: '红色' }), testGarment('blue', { color: '蓝色' }),
  testGarment('trousers', { category: 'bottom' }), testGarment('shoes', { category: 'shoes' })
];
function input(text = '') {
  return {
    wardrobe,
    conditions: { preference: { text, imageIds: ['img'] } },
    referenceImages: new Map([['img', new Blob(['private-image'], { type: 'image/png' })]])
  };
}
function mockCanvas(pixels: number[]) {
  vi.stubEnv('NEXT_PUBLIC_RUNTIME_TARGET', 'pages');
  const close = vi.fn();
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ close })));
  const context = { drawImage: vi.fn(), getImageData: () => ({ data: pixels }) };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  return close;
}
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('静态推荐页的参考图', () => {
  it('仅上传图片也实际影响选择，不改写偏好草稿', async () => {
    const pixels = [255, 0, 0, 255];
    const close = mockCanvas(pixels);
    const request = input();
    expect((await requestAIRecommendation(request)).garmentIds).toContain('red');
    pixels.splice(0, 3, 0, 0, 255);
    expect((await requestAIRecommendation(request)).garmentIds).toContain('blue');
    expect(request.conditions.preference).toEqual({ text: '', imageIds: ['img'] });
    expect(close).toHaveBeenCalledTimes(2);
  });
  it('自带 Key 的请求仅加入色调文字，保留原偏好', async () => {
    mockCanvas([0, 0, 255, 255]);
    vi.stubGlobal('window', { sessionStorage: { getItem: () => 'mock' }, location: { origin: 'http://localhost' } });
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      choices: [{ message: { content: JSON.stringify({ garmentIds: ['blue','trousers','shoes'], reason: '搭配' }) } }]
    }));
    vi.stubGlobal('fetch', fetcher);
    await requestAIRecommendation(input('通勤'));
    const body = String(fetcher.mock.calls[0][1]?.body);
    const prompt = JSON.parse(body).messages[0].content;
    expect(prompt).toContain('"text":"通勤"');
    expect(prompt).toContain('"referenceTones":["蓝色"]');
    expect(body).not.toMatch(/private-image|image_url|base64/);
  });
  it('禁用偏好不读图，透明图明确失败', async () => {
    const close = mockCanvas([0, 0, 0, 0]);
    await requestAIRecommendation({ wardrobe, conditions: {} });
    expect(createImageBitmap).not.toHaveBeenCalled();
    await expect(requestAIRecommendation(input())).rejects.toMatchObject({ code: 'INVALID_REFERENCE_IMAGES' });
    expect(close).toHaveBeenCalledOnce();
  });
});
