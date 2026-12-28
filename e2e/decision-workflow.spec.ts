import { expect, test, type Page } from '@playwright/test';
import { button, capture, visit } from './helpers/decisions';
import { mockWeather } from './helpers/recommendation';

const garments = [
  ['白色棉质衬衫','top','白色'],
  ['深灰直筒西裤','bottom','深灰色'],
  ['低帮小白鞋','shoes','白色'],
  ['黑色乐福鞋','shoes','黑色']
] as const;

const card = (page:Page,name:string) => page.locator('.wardrobe-item').filter({hasText:name});
const loaded = (page:Page) => expect(page.locator('[data-settings-loaded=true]')).toBeVisible();

test('真实衣橱从空白录入、标鞋、选定、用尽、暂停，到新浏览器的文件恢复',async ({page,browser,baseURL}) => {
  const errors:string[] = [];
  page.on('pageerror',e => errors.push(e.message));
  const statuses:number[] = [];
  page.on('response',r => { if(r.url().endsWith('/api/recommendation')) statuses.push(r.status()); });
  await mockWeather(page);
  await page.setViewportSize({width:390,height:844});
  await page.goto('/wardrobe');
  await expect(page.getByText('真实衣橱 · 仅本浏览器保存')).toBeVisible();
  for (const [name,category,color] of garments) {
    await button(page,'＋ 添加衣物').click();
    const form = page.getByRole('dialog');
    await form.getByLabel('名称').fill(name);
    await form.getByLabel('类别').selectOption(category);
    await form.getByLabel('颜色').fill(color);
    if (category==='top') await capture(page,'quick');
    await button(form,'快速保存').click();
    await expect(card(page,name)).toBeVisible();
  }
  await button(page,'查看黑色乐福鞋详情').click();
  await button(page,'好走').click();
  await expect(button(page,'好走')).toHaveAttribute('aria-pressed','true');
  await button(page,'关闭弹窗').click();
  await button(card(page,'白色棉质衬衫'),'用这件搭').click();
  await loaded(page);
  expect(statuses).toEqual([]);
  await page.getByLabel('本次穿搭要求').fill('上班，步行，不穿小白鞋');
  await button(page,'生成穿搭').click();
  const list = page.locator('.outfit-garment-info strong');
  const onlyOutfit = ['白色棉质衬衫','深灰直筒西裤','黑色乐福鞋'];
  await expect(list).toHaveText(onlyOutfit);
  await expect(page.locator('.ww-fixed')).toHaveText('已固定');
  await expect(page.getByText(/你记过这双鞋适合走路/)).toBeVisible();
  expect(statuses).toEqual([200]);
  await button(page,'就穿这套').click();
  await button(page,'按这套穿了').click();
  await expect(page.locator('.ww-day strong')).toContainText('按这套穿了');
  await button(page,'换一套').click();
  await expect(page.locator('.ww-results').getByRole('alert')).toContainText('都看过了');
  await expect(list).toHaveText(onlyOutfit);
  await visit(page,'我的衣橱');
  await button(card(page,'黑色乐福鞋'),'暂时不推荐').click();
  await button(page,'确认暂停').click();
  await expect(button(card(page,'黑色乐福鞋'),'恢复推荐')).toBeEnabled();
  await visit(page,'穿搭推荐');
  await loaded(page);
  await button(page,'生成穿搭').click();
  await expect(page.getByRole('alert').filter({hasText:'还缺可用的鞋履'})).toBeVisible();
  await expect(page.locator('.ww-missing')).toContainText('黑色乐福鞋正在暂停。低帮小白鞋本次已排除。');
  await expect(page.locator('.ww-missing').getByRole('link',{name:'去衣橱恢复或添加'})).toBeVisible();
  await capture(page,'missing');
  await expect(list).toHaveText(onlyOutfit);
  await expect(page.getByLabel('本次穿搭要求')).toHaveValue('上班，步行，不穿小白鞋');
  await visit(page,'我的偏好');
  const wait = page.waitForEvent('download');
  await button(page,'导出本机备份').click();
  const download = await wait;
  expect(download.suggestedFilename()).toMatch(/\.wearwise$/);
  const clean = await browser.newPage({baseURL,viewport:{width:390,height:844}});
  try {
    await mockWeather(clean);
    clean.on('pageerror',e => errors.push(e.message));
    await clean.goto('/preferences');
    await clean.getByLabel('导入本机备份').setInputFiles(await download.path());
    await expect(clean.locator('.ww-backup-check')).toContainText('4 件衣物 · 0 条灵感 · 0 条偏好 · 1 条步行备注 · 1 天穿着记录');
    await clean.locator('.ww-backup-check').scrollIntoViewIfNeeded();
    await capture(clean,'restore');
    await button(clean,'确认恢复到空衣橱').click();
    await expect(clean.getByText('已恢复到真实衣橱。')).toBeVisible();
    await clean.reload();
    await expect(clean.locator('.ww-day strong')).toContainText('按这套穿了');
    await visit(clean,'我的衣橱');
    await expect(clean.locator('.wardrobe-item')).toHaveCount(4);
    await expect(button(card(clean,'黑色乐福鞋'),'恢复推荐')).toBeEnabled();
    await button(clean,'查看黑色乐福鞋详情').click();
    await expect(button(clean,'好走')).toHaveAttribute('aria-pressed','true');
    await button(clean,'关闭弹窗').click();
    await visit(clean,'穿搭推荐');
    await loaded(clean);
    await expect(clean.getByLabel('本次穿搭要求')).toHaveValue('');
    await expect(clean.getByText('还没有穿搭推荐')).toBeVisible();
  } finally { await clean.close(); }
  expect(errors).toEqual([]);
});

test('旧标签页无法把新页面的条件发送到模型，也不能覆盖新值', async ({page,context}) => {
  await context.addInitScript(() => localStorage.setItem('wearwise-mode','demo'));
  const requests:string[] = [];
  context.on('request',r => { if (r.url().endsWith('/api/recommendation')) requests.push(r.method()); });
  await mockWeather(page);
  await page.goto('/recommendations');
  await loaded(page);
  const other = await context.newPage();
  await mockWeather(other);
  await other.goto('/recommendations');
  await loaded(other);
  const field = (p:Page) => p.getByLabel('本次穿搭要求');
  await field(other).fill('开会，不穿小白鞋');
  await expect(other.getByLabel('待应用的单品条件')).toContainText('小白鞋');
  await other.reload();
  await expect(field(other)).toHaveValue('开会，不穿小白鞋');
  await button(page,'生成穿搭').click();
  await expect(page.locator('.ww-results').getByRole('alert')).toContainText('另一页已修改');
  expect(requests).toHaveLength(0);
  await field(page).fill('不穿外套');
  await expect(page.locator('.ww-results').getByRole('alert')).toContainText('未覆盖原草稿');
  await page.reload();
  await expect(field(page)).toHaveValue('开会，不穿小白鞋');
  expect(requests).toHaveLength(0);
});

test('免 Key 灵感仅取色，按这张搭只带已确认的标签，不调用云端或立即推荐', async ({page}) => {
  const requests:string[] = [];
  page.on('request',r => {
    if (/\/api\/(inspiration|recommendation)|openrouter\.ai/.test(r.url())) requests.push(r.url());
  });
  await mockWeather(page);
  await page.goto('/inspiration');
  await expect(page.getByText(/图片仅在本机取色/)).toBeVisible();
  await page.getByLabel('＋ 上传灵感').setInputFiles('tests/fixtures/synthetic-shirt.jpg');
  const dialog = page.getByRole('dialog');
  await expect(button(dialog,'确认保存')).toBeEnabled();
  await expect(dialog.locator('textarea')).toHaveValue(/取色包含背景/);
  await expect(dialog.locator('textarea')).not.toHaveValue(/喜欢|偏爱/);
  await button(dialog,'确认保存').click();
  await button(page,'按这张搭').click();
  const tag = await dialog.locator('button[aria-pressed=true]').first().innerText();
  await button(dialog,'带入穿搭推荐').click();
  await loaded(page);
  const text = await page.getByLabel('本次穿搭要求').inputValue();
  expect(text).toContain(tag);
  expect(text).not.toContain('取色包含背景');
  await expect(page.getByText('还没有穿搭推荐')).toBeVisible();
  expect(requests).toEqual([]);
});

for (const skip of [false,true]) {
  test('跨过北京午夜只追问昨天的选择，' + (skip ? '允许跳过' : '允许补记'), async ({page}) => {
    await page.addInitScript(() => localStorage.setItem('wearwise-mode','demo'));
    await mockWeather(page);
    await page.clock.setFixedTime(new Date('2026-12-28T15:59:50Z'));
    await page.goto('/');
    await button(page,'就穿这套').click();
    await expect(page.locator('.ww-day strong')).toHaveText('今天 · 已选定');
    await page.clock.setFixedTime(new Date('2026-12-28T16:00:10Z'));
    await page.reload();
    await expect(button(page,'昨天穿了这套吗？')).toBeVisible();
    await expect(button(page,'就穿这套')).toBeEnabled();
    if (skip) {
      await button(page,'先跳过').click();
    } else {
      await button(page,'昨天穿了这套吗？').click();
      await button(page,'按这套穿了').click();
    }
    await expect(page.locator('.ww-yesterday')).toHaveCount(0);
    await page.reload();
    await expect(button(page,'就穿这套')).toBeEnabled();
    await expect(page.locator('.ww-yesterday')).toHaveCount(0);
    await visit(page,'我的偏好');
    await expect(page.locator('.ww-day strong')).toHaveText('2026-12-28 · ' + (skip ? '已选定':'按这套穿了'));
  });
}

test('键盘可关闭单品选择，本机参考图只发色调、固定项与排除条件共同生效', async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('wearwise-mode','demo'));
  await mockWeather(page);
  await page.goto('/recommendations');
  await loaded(page);
  const picker = button(page,'固定或排除单品');
  await picker.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(picker).toBeFocused();
  await page.getByLabel('本次穿搭要求').fill('想穿白衬衫，不穿小白鞋');
  await page.locator('.condition-upload input').setInputFiles('tests/fixtures/synthetic-shirt.jpg');
  await expect(page.locator('.condition-references img')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.condition-references img')).toHaveCount(1);
  const sending = page.waitForRequest('**/api/recommendation');
  await button(page,'生成穿搭').click();
  const request = await sending;
  expect(request.headers()['content-type']).toContain('application/json');
  const input = request.postDataJSON();
  expect(input.conditions.referenceTones.length).toBeGreaterThan(0);
  expect(input.conditions.preference.imageIds).toHaveLength(0);
  expect(input.conditions.preference.text).toBe('想穿白衬衫，不穿小白鞋');
  await expect(page.locator('.ww-fixed')).toHaveText('已固定');
  await expect(button(page,'换掉白色棉质衬衫')).toHaveCount(0);
  await expect(button(page,'换掉低帮小白鞋')).toHaveCount(0);
});

test('页面保留本机提示时，云端能力变化不能自动上传参考图',async ({page}) => {
  await page.addInitScript(() => localStorage.setItem('wearwise-mode','demo'));
  await mockWeather(page);
  let engine = 'local';
  await page.route('**/api/capabilities',route => route.fulfill({json:{recommendation:{engine}}}));
  const sent:string[] = [];
  await page.route('**/api/recommendation',route => {sent.push(route.request().method());return route.abort();});
  await page.goto('/recommendations');
  await loaded(page);
  await page.getByLabel('本次穿搭要求').fill('开会');
  await expect(page.getByText(/仅在本机提取参考图/)).toBeVisible();
  await page.locator('.condition-upload input').setInputFiles('tests/fixtures/synthetic-shirt.jpg');
  await expect(page.getByAltText('本次喜好参考图')).toBeVisible();
  engine = 'cloud';
  await button(page,'生成穿搭').click();
  await expect(page.locator('.ww-results').getByRole('alert')).toContainText('处理方式已变化');
  await expect(page.getByAltText('本次喜好参考图')).toBeVisible();
  expect(sent).toHaveLength(0);
});

test('尺寸超限的灵感图在调用已配置的模型前被拦截，可以原位换图',async ({page}) => {
  await page.route('**/api/capabilities',route => route.fulfill({json:{recommendation:{engine:'cloud'}}}));
  let uploads = 0;
  await page.route('**/api/inspiration/analyze',route => {
    uploads++;
    return route.fulfill({json:{ok:true,data:{name:'测试照片',analysis:'灰色配色',tags:[]}}});
  });
  await mockWeather(page);
  await page.goto('/inspiration');
  await expect(page.getByText(/原图会发给 OpenRouter/)).toBeVisible();
  const tooLarge = Buffer.alloc(24);
  tooLarge.set([137,80,78,71,13,10,26,10]); tooLarge.writeUInt32BE(8064,16); tooLarge.writeUInt32BE(6048,20);
  await page.getByLabel('＋ 上传灵感').setInputFiles({name:'large.png',mimeType:'image/png',buffer:tooLarge});
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('4800 万');
  await expect(button(page,'确认保存')).toBeDisabled();
  expect(uploads).toBe(0);
  await page.getByLabel('更换图片').setInputFiles('tests/fixtures/synthetic-shirt.jpg');
  await expect(button(page,'确认保存')).toBeEnabled();
  expect(uploads).toBe(1);
});
