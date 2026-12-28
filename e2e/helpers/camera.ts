import { open } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { button } from './decisions';

type CameraWindow = Window & { testStreams:MediaStream[]; releaseStream?:()=>void };
async function fakeCamera(page:Page,base:string,mode:'pass'|'deny'|'late') {
  await page.addInitScript(({base,mode})=>{
    localStorage.setItem('wearwise-mode','real');
    const w=window as unknown as CameraWindow;
    w.testStreams=[];
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,
      value:async (constraints:MediaStreamConstraints)=>{
        if (constraints.audio || !constraints.video) throw Error('只应访问画面');
        if (mode==='deny') throw new DOMException('拒绝测试授权','NotAllowedError');
        const photo=new Image();
        photo.src=base+'/demo/catalog/raw/14_raw_shirt_on_hanger.jpg';
        await photo.decode();
        const canvas=document.createElement('canvas');
        canvas.width=photo.naturalWidth; canvas.height=photo.naturalHeight;
        const ctx=canvas.getContext('2d')!;
        ctx.drawImage(photo,0,0);
        const stream=canvas.captureStream(8);
        w.testStreams.push(stream);
        const timer=setInterval(()=>{
          if (stream.active) ctx.drawImage(photo,0,0); else clearInterval(timer);
        },160);
        if (mode==='late') await new Promise<void>(resolve=>{ w.releaseStream=resolve; });
        return stream;
      }
    });
  },{base,mode});
  await page.goto(base+'/wardrobe'+(base?'/':''));
  await button(page,'＋ 添加衣物').click();
  await button(page,'拍照入库').click();
}

const tracks=(page:Page)=>page.evaluate(()=>(window as unknown as CameraWindow).testStreams.flatMap(s=>s.getTracks().map(track=>track.readyState)));

export function cameraCases(pages:boolean) {
  const base=pages?'/wearwise':'';
  test('模拟后摄，真实白底与本机图文识别，手动修正后保存并重读',async({page})=>{
    test.setTimeout(155000);
    const outgoing:string[]=[], models=new Set<string>();
    page.on('request',r=>{
      if (r.url().includes('/models/')) models.add(r.url().split('/').pop()!);
      if (['GET','HEAD'].includes(r.method())) return;
      // 仅放行 Next 开发工具在本机解析源码位置的已知 JSON 结构，不能笼统忽略框架路径。
      const url=new URL(r.url());
      if (!pages && url.origin==='http://127.0.0.1:3000' && url.pathname==='/__nextjs_original-stack-frames' &&
          r.method()==='POST' && !/data:image|base64,|\/9j\/|multipart\/form-data/.test(r.postData()??'')) {
        try {
          const body=r.postDataJSON();
          if (Array.isArray(body.frames) && Object.keys(body).every(key=>
            ['frames','isServer','isEdgeServer','isAppDirectory'].includes(key))) return;
        } catch { /* 未知请求按外发记录。 */ }
      }
      outgoing.push(url.origin+url.pathname);
    });
    await page.route('https://openrouter.ai/**',r=>r.abort());
    await page.setViewportSize({width:390,height:844});
    await fakeCamera(page,base,'pass');
    await button(page,'拍下照片').click();
    await expect(page.getByAltText('待确认的拍照预览')).toBeVisible();
    expect(await tracks(page)).toEqual(['ended']);
    await button(page,'重拍').click();
    await button(page,'拍下照片').click();
    await button(page,'使用照片并识别').click();
    expect(await tracks(page)).toEqual(['ended','ended']);
    await expect(page.getByRole('status').filter({hasText:'本机图文识别完成'})).toBeVisible({timeout:120000});
    for (const name of ['model_fp16.onnx','vision-q8.onnx','labels-v1.json','colors-v1.json']) expect(models.has(name)).toBe(true);
    expect(outgoing).toEqual([]);
    await expect(page.locator('.candidate-picks [aria-pressed=true]')).toHaveCount(1);
    await expect(page.locator('.fields-grid select').first()).toHaveValue('top');
    await expect(page.getByLabel('名称',{exact:true})).not.toHaveValue('');
    await expect(page.getByLabel('颜色',{exact:true})).toHaveValue('白色');
    await page.getByLabel('名称',{exact:true}).fill('牛津纺通勤衬衫');
    await page.getByLabel('颜色',{exact:true}).fill('暖白色');
    await expect(page.getByLabel('名称',{exact:true})).toHaveValue('牛津纺通勤衬衫');
    await button(page,'确认保存').click();
    await expect(page.locator('.wardrobe-item')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('.wardrobe-item h2')).toHaveText('牛津纺通勤衬衫');
    await expect(page.getByAltText('牛津纺通勤衬衫白底图')).toBeVisible();
    expect(outgoing).toEqual([]);
  });

  test('相机拒绝后能继续用系统照片，也能退出改为手填',async({page})=>{
    await fakeCamera(page,base,'deny');
    const camera=page.getByRole('dialog',{name:'拍摄一件衣物'});
    await expect(camera.getByRole('alert')).toContainText('未获得相机权限');
    await expect(button(camera,'系统拍照或相册')).toBeVisible();
    await page.getByLabel('系统相机拍照').setInputFiles('public/demo/catalog/raw/14_raw_shirt_on_hanger.jpg');
    await expect(page.getByAltText('待确认的拍照预览')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(camera).toHaveCount(0);
    await expect(button(page,'快速保存')).toBeEnabled();
    expect(await tracks(page)).toEqual([]);
  });

  test('授权尚未返回时关窗，迟到的媒体流也会停止',async({page})=>{
    await fakeCamera(page,base,'late');
    await expect.poll(()=>tracks(page)).toEqual(['live']);
    await page.keyboard.press('Escape');
    await page.evaluate(()=>(window as unknown as CameraWindow).releaseStream?.());
    await expect.poll(()=>tracks(page)).toEqual(['ended']);
    await expect(page.getByRole('dialog',{name:'拍摄一件衣物'})).toHaveCount(0);
    await expect(button(page,'快速保存')).toBeEnabled();
  });

  test('中断后按原始字节续传白底模型，停止图文识别仍可保存手填资料',async({page})=>{
    test.setTimeout(130000);
    await page.addInitScript(()=>localStorage.setItem('wearwise-mode','real'));
    await page.setViewportSize({width:390,height:844});
    const ranges:(string|undefined)[]=[];
    let resume!:()=>void,stop!:()=>void;
    const waiting=new Promise<void>(done=>{resume=done;});
    const clip=new Promise<void>(done=>{stop=done;});
    const file=await open('public/models/birefnet/model_fp16.onnx','r');
    const first=Buffer.alloc(512*1024);
    try { await file.read(first,0,first.length,0); } finally { await file.close(); }
    await page.route('**/models/birefnet/model_fp16.onnx',async route=>{
      ranges.push(route.request().headers().range);
      if (ranges.length===1) return route.fulfill({status:200,contentType:'application/octet-stream',body:first});
      await waiting;
      return route.continue();
    });
    await page.route('**/models/clip/vision-q8.onnx',async route=>{
      await clip;
      await route.abort().catch(()=>{});
    });
    try {
      await page.goto(base+'/wardrobe'+(base?'/':''));
      await button(page,'＋ 添加衣物').click();
      await page.getByLabel('衣物照片（可选）').setInputFiles('public/demo/catalog/raw/14_raw_shirt_on_hanger.jpg');
      const progress=page.getByRole('progressbar',{name:'白底模型加载进度'});
      await expect(progress).toHaveAttribute('value',String(first.length));
      await expect(progress).toHaveAttribute('max','98484532');
      await expect(page.getByRole('status').filter({hasText:'正在续传白底模型'})).toBeVisible();
      await expect.poll(()=>ranges).toEqual([undefined,'bytes=524288-']);
      resume();
      await button(page,'本机识别').click({timeout:90000});
      await expect(page.getByRole('progressbar',{name:'识别模型加载进度'})).toBeVisible();
      await expect(page.getByAltText('照片预览')).toBeVisible();
      await page.getByLabel('名称',{exact:true}).fill('留下这件衬衫');
      await button(page,'停止识别，保留白底图').click();
      stop();
      await expect(page.getByRole('progressbar')).toHaveCount(0);
      await expect(page.getByLabel('名称',{exact:true})).toHaveValue('留下这件衬衫');
      await page.getByLabel('颜色',{exact:true}).fill('米白色');
      await button(page,'确认保存').click();
      await expect(page.locator('.wardrobe-item h2')).toHaveText('留下这件衬衫');
      await page.reload();
      await expect(page.getByAltText('留下这件衬衫白底图')).toBeVisible();
    } finally {
      resume(); stop();
    }
  });
}
