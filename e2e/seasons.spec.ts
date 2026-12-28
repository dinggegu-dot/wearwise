import { expect, test } from '@playwright/test';
import { cameraCases } from './helpers/camera';
import { seasonCases } from './helpers/seasons';

cameraCases(false);
seasonCases(false);

test('演示快捷场景不会打开已关闭的记忆、天气和喜好，也不会自动发送参考图',async({page})=>{
  await page.addInitScript(()=>localStorage.setItem('wearwise-mode','demo'));
  await page.route('**/api/capabilities',r=>r.fulfill({json:{recommendation:{engine:'cloud'}}}));
  const requests:{json:boolean;conditions:Record<string,unknown>}[]=[];
  await page.route('**/api/recommendation',r=>{
    const json=r.request().headers()['content-type']?.includes('application/json');
    requests.push({json,conditions:json?r.request().postDataJSON().conditions:{}});
    return r.fulfill({status:503,json:{ok:false,message:'已截获模拟请求'}});
  });
  await page.goto('/recommendations');
  const check=(name:string)=>page.getByRole('checkbox',{name,exact:true});
  const memory=check('长期记忆与偏好'), weather=check('天气'), preference=check('本次喜好');
  await preference.check();
  await page.locator('.condition-upload input').setInputFiles('tests/fixtures/synthetic-shirt.jpg');
  await expect(page.getByAltText('本次喜好参考图')).toBeVisible();
  const preset=page.getByRole('button',{name:'清晨商务通勤会议'});
  await preset.click();
  await expect(page.getByText(/已保留你的本次喜好/)).toBeVisible();
  expect(requests).toEqual([]);
  await memory.uncheck();
  await weather.uncheck();
  await preference.uncheck();
  await page.getByRole('button',{name:/课堂汇报/}).click();
  await expect(page.getByText(/本次喜好仍然关闭/)).toBeVisible();
  for (const control of [memory,weather,preference]) await expect(control).not.toBeChecked();
  expect(requests).toEqual([]);
  await page.getByRole('button',{name:'生成穿搭',exact:true}).click();
  await expect.poll(()=>requests.length).toBe(1);
  expect(requests[0].json).toBe(true);
  expect(requests[0].conditions.scene).toBeTruthy();
  for (const key of ['preference','memory','weather','outfitFeedback','rotation','referenceTones','walking'])
    expect(requests[0].conditions).not.toHaveProperty(key);
  await page.reload();
  await expect(preference).not.toBeChecked();
  await expect(page.getByRole('button',{name:/开启已保留的本次喜好.*1 张图/})).toBeVisible();
});
