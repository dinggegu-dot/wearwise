import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

test('静态在线版首访即进入真实12件实拍示例模式，五页与免 Key 首页/抠图/推荐/灵感/偏好全链路可用', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', response => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });

  // 1. 首访自动进入实拍胶囊衣橱（12 件真实 JPEG，零假 SVG），首页立即呈现今日穿搭并支持单件冻结替换
  await page.goto('/wearwise/');
  await expect(page.getByText('示例模式 · 示例数据')).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI 引擎：免 Key 本地引擎' })).toBeVisible();
  await expect(page.getByText('12 件衣物')).toBeVisible();
  await expect(page.getByRole('button', { name: '换一套' })).toBeVisible();
  await expect(page.getByRole('button', { name: '换掉低帮小白鞋' })).toBeVisible();

  // 校验 IndexedDB 中存储的示例衣物图片为真实摄影 JPEG，而非 SVG 假图形
  const mediaTypes = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('wearwise-demo-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      const blobs = await new Promise<Array<{ id: string; blob: Blob }>>((resolve, reject) => {
        const tx = db.transaction('media', 'readonly');
        const req = tx.objectStore('media').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      return blobs.map(item => item.blob.type);
    } finally {
      db.close();
    }
  });
  expect(mediaTypes.length).toBeGreaterThanOrEqual(13);
  expect(mediaTypes.every(type => type === 'image/jpeg')).toBe(true);

  // 点击「换掉低帮小白鞋」验证单件冻结替换：衬衫与休闲裤留在原位，鞋履更换
  await page.getByRole('button', { name: '换掉低帮小白鞋' }).click();
  await expect(page.getByRole('button', { name: '换掉白色棉质衬衫' })).toBeVisible();
  await expect(page.getByRole('button', { name: '换掉浅灰色直筒休闲裤' })).toBeVisible();
  await expect(page.getByRole('button', { name: '换掉低帮小白鞋' })).toHaveCount(0);

  // 2. 我的衣橱：确认 12 件实拍白底卡片 + 试玩「床上的燕麦毛衣」原照 → 白底抠图对照 + AI 判断说明 → 保存入库
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的衣橱' }).click();
  await expect(page).toHaveURL(/\/wearwise\/wardrobe\/$/);
  await expect(page.locator('.wardrobe-grid article')).toHaveCount(12);
  await page.getByRole('button', { name: '＋ 添加衣物' }).click();
  await page.getByRole('button', { name: /床上的燕麦毛衣/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'AI 识别完成' })).toBeVisible();
  await expect(page.getByText('查看 AI 判断说明（3 条）')).toBeVisible();
  await expect(page.getByLabel('名称')).toHaveValue('米色圆领长袖针织毛衣');
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page.locator('.wardrobe-grid article')).toHaveCount(13);

  // 3. 穿搭推荐页：一键代入典型场景生成搭配、提交永久反馈并刷新保留
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '穿搭推荐' }).click();
  await expect(page).toHaveURL(/\/wearwise\/recommendations\/$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: '穿搭推荐.' })).toBeVisible();
  await page.getByRole('button', { name: /清晨商务通勤会议/ }).click();
  const outfit = page.locator('article').filter({ hasText: '当前穿搭' });
  await expect(outfit).toBeVisible();
  await outfit.getByRole('button', { name: '♡ 喜欢', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('西装与直筒西裤比例利落');
  await dialog.getByRole('radio', { name: /永久适用/ }).check();
  await page.getByRole('button', { name: '提交反馈' }).click();
  await page.getByRole('button', { name: '暂时不换，返回' }).click();
  await page.reload();
  await expect(outfit).toBeVisible();

  // 4. 穿搭灵感页：预置 1 条咖啡馆灵感，试玩商务通勤灵感 → 自动分析 → 确认保存 → 同步至我的偏好
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '穿搭灵感' }).click();
  await expect(page).toHaveURL(/\/wearwise\/inspiration\/$/);
  await expect(page.getByRole('heading', { name: '秋日都市漫步：卡其风衣 × 燕麦针织' })).toBeVisible();
  await page.getByRole('button', { name: '试玩示例灵感' }).click();
  const inspDialog = page.getByRole('dialog');
  await expect(inspDialog.getByRole('button', { name: '确认保存' })).toBeEnabled();
  await inspDialog.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByRole('heading', { name: '清晨写字楼：藏青西装 × 白衬衫利落通勤' })).toBeVisible();

  // 5. 我的偏好页：同时可见明确偏好、灵感归纳（含新同步项）与带搭配快照的永久反馈
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的偏好' }).click();
  await expect(page).toHaveURL(/\/wearwise\/preferences\/$/);
  await expect(page.getByText('喜欢直筒版型裤装，偏好低饱和度中性配色')).toBeVisible();
  await expect(page.getByText('喜欢温润的中性色')).toBeVisible();
  await expect(page.getByText('喜欢干净克制的通勤配色')).toBeVisible();
  await expect(page.getByText(/西装与直筒西裤比例利落/)).toBeVisible();

  // 6. 切回真实衣橱，隔离保存自定义衣物并刷新保留
  await page.getByRole('button', { name: '切换真实衣橱' }).click();
  await expect(page.getByText('真实衣橱 · 仅本浏览器保存')).toBeVisible();
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的衣橱' }).click();
  await page.getByRole('button', { name: '＋ 添加衣物' }).click();
  await page.getByLabel('名称').fill('静态版白衬衫');
  await page.getByLabel('颜色').fill('白色');
  await page.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByRole('heading', { name: '静态版白衬衫' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '静态版白衬衫' })).toBeVisible();
  expect(failed).toEqual([]);
});

test('静态网站加载固定 BiRefNet 模型，白底图片保存后刷新仍可读取', async ({ page }) => {
  test.setTimeout(120000);
  await page.goto('/wearwise/wardrobe/');
  await page.getByRole('button', { name: '切换真实衣橱' }).click();
  await expect(page.getByText('真实衣橱 · 仅本浏览器保存')).toBeVisible();
  await page.getByRole('button', { name: '＋ 添加衣物' }).click();
  const modelResponse = page.waitForResponse(response => response.url().endsWith('/wearwise/models/birefnet/model_fp16.onnx'));
  await page.getByLabel('衣物照片（可选）').setInputFiles(path.resolve('tests/fixtures/synthetic-shirt.jpg'));
  const response = await modelResponse;
  expect(response.status()).toBe(200);
  // Chrome may evict a 94 MiB response body from its inspector cache; verify the exact exported asset instead.
  const model = await readFile(path.resolve('out/models/birefnet/model_fp16.onnx'));
  expect(model.length).toBe(98484532);
  expect(createHash('sha256').update(model).digest('hex')).toBe('eff9216bb2f9d3f023d9c2b7196845a7485739ab1f231593633e4d2344ffc516');
  await expect(page.getByRole('status').filter({ hasText: '白底处理完成' })).toBeVisible({ timeout: 90000 });
  const whiteCorner = (selector: string) => page.locator(selector).evaluate((image: HTMLImageElement) => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  });
  expect((await whiteCorner('img[alt="照片预览"]')).every(channel => channel > 248)).toBe(true);
  await page.getByLabel('名称').fill('静态白底测试衣物');
  await page.getByLabel('颜色').fill('红色');
  await page.getByRole('button', { name: '确认保存' }).click();
  const saved = page.locator('article').filter({ hasText: '静态白底测试衣物' });
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(saved.locator('img')).toBeVisible();
  expect((await saved.locator('img').evaluate((image: HTMLImageElement) => {
    const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d')!; context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3));
  })).every(channel => channel > 248)).toBe(true);
});

test('首次素材离线，恢复后原位补齐实拍图，并支持只有参考图的推荐', async ({ page }) => {
  const asset = '**/demo/catalog/wardrobe/*.jpg';
  await page.route(asset, route => route.abort());
  await page.goto('/wearwise/');
  await expect(page.getByText('12 件衣物')).toBeVisible();
  const media = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('wearwise-demo-v1');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      return await new Promise<{ id: string; type: string }[]>((resolve, reject) => {
        const req = db.transaction('media').objectStore('media').getAll();
        req.onsuccess = () => resolve(req.result.map(({ id, blob }) => ({ id, type: blob.type })));
        req.onerror = () => reject(req.error);
      });
    } finally { db.close(); }
  });
  const before = await media();
  expect(before.filter(m => m.type === 'image/svg+xml')).toHaveLength(12);
  await page.unroute(asset);
  await page.reload();
  await expect(page.getByText('12 件衣物')).toBeVisible();
  expect(await media()).toEqual(before.map(({ id }) => ({ id, type: 'image/jpeg' })));
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '穿搭推荐' }).click();
  await page.getByRole('checkbox', { name: '本次喜好' }).check();
  await expect(page.getByText(/仅在本机提取参考图/)).toBeVisible();
  await page.locator('.condition-upload input').setInputFiles('tests/fixtures/synthetic-shirt.jpg');
  await expect(page.getByAltText('本次喜好参考图')).toBeVisible();
  await page.getByRole('button', { name: '生成穿搭', exact: true }).click();
  await expect(page.getByRole('heading', { name: '当前穿搭' })).toBeVisible();
});
