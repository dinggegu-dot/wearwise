import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

test('静态在线版首访即进入示例模式，五页与免 Key 首页/推荐/灵感/偏好全链路可用', async ({ page }) => {
  const failed: string[] = [];
  page.on('response', response => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });

  // 1. 首访自动进入示例衣橱（8 件可用），首页可直接生成今日穿搭并单件替换
  await page.goto('/wearwise/');
  await expect(page.getByText('示例模式 · 示例数据')).toBeVisible();
  await expect(page.getByRole('button', { name: 'AI 引擎：免 Key 本地引擎' })).toBeVisible();
  await expect(page.getByRole('button', { name: '生成今日穿搭' })).toBeEnabled();
  await page.getByRole('button', { name: '生成今日穿搭' }).click();
  await expect(page.getByRole('button', { name: '换一套' })).toBeVisible();

  // 2. 穿搭推荐页：免 Key 生成穿搭、换一套、提交永久反馈并刷新保留
  await page.getByRole('link', { name: '穿搭推荐', exact: true }).click();
  await expect(page).toHaveURL(/\/wearwise\/recommendations\/$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: '穿搭推荐.' })).toBeVisible();
  await expect(page.getByRole('button', { name: '生成穿搭' })).toBeEnabled();
  await page.getByRole('button', { name: '生成穿搭' }).click();
  const outfit = page.locator('article').filter({ hasText: '当前穿搭' });
  await expect(outfit).toBeVisible();
  await outfit.getByRole('button', { name: '♡ 喜欢', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('textbox').fill('配色干净，方便步行');
  await page.getByRole('button', { name: '提交反馈' }).click();
  await page.getByRole('button', { name: '暂时不换，返回' }).click();
  await page.reload();
  await expect(outfit).toBeVisible();

  // 3. 穿搭灵感页：一键试玩示例灵感 → 自动分析 → 确认保存 → 同步至我的偏好
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '穿搭灵感' }).click();
  await expect(page).toHaveURL(/\/wearwise\/inspiration\/$/);
  await page.getByRole('button', { name: '试玩示例灵感' }).click();
  const inspDialog = page.getByRole('dialog');
  await expect(inspDialog.getByRole('button', { name: '确认保存' })).toBeEnabled();
  await inspDialog.getByRole('button', { name: '确认保存' }).click();
  await expect(page.getByRole('heading', { name: '暖中性色咖啡馆叠穿灵感' })).toBeVisible();

  // 4. 我的偏好页：可见灵感归纳自动同步结果
  await page.getByRole('navigation', { name: '主导航' }).getByRole('link', { name: '我的偏好' }).click();
  await expect(page).toHaveURL(/\/wearwise\/preferences\/$/);
  await expect(page.getByText('喜欢温润的中性色')).toBeVisible();

  // 5. 切回真实衣橱，隔离保存自定义衣物并刷新保留
  await page.getByRole('button', { name: '切换真实衣橱' }).click();
  await expect(page.getByText('真实衣橱 · 仅本浏览器保存')).toBeVisible();
  await page.getByRole('link', { name: '我的衣橱', exact: true }).click();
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
