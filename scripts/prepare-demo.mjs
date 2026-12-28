import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';

// 只处理 Pages 构建临时目录。源照片、用户照片和衣志原尺寸插图保持不变。
// 已有示例库用 JPEG 标识实拍图，离线修复也依赖这个类型。
export async function prepareDemo(staging) {
  const catalog = join(staging, 'public', 'demo', 'catalog');
  const wardrobe = join(catalog, 'wardrobe');
  const refs = join(catalog, 'refs');
  const previews = {};
  for (const name of await readdir(wardrobe)) {
    if (!name.endsWith('.jpg')) continue;
    const file = join(wardrobe, name);
    const image = sharp(await readFile(file));
    const preview = await image.clone().resize({width: 320}).webp({quality: 74}).toBuffer();
    previews['wardrobe/' + name] = 'data:image/webp;base64,' + preview.toString('base64');
    await image.resize({width: 456, withoutEnlargement: true}).jpeg({quality: 76, mozjpeg: true}).toFile(file);
  }
  for (const name of await readdir(refs)) {
    if (!name.endsWith('.jpg')) continue;
    const source = sharp(join(refs, name));
    const preview = await source.clone().resize({width: 164}).webp({quality: 63}).toBuffer();
    previews['refs/' + name] = 'data:image/webp;base64,' + preview.toString('base64');
    await source.clone().resize({width: 440}).jpeg({quality: 76, mozjpeg: true}).toFile(join(refs, 'sample-' + name));
    await source.resize({width: 496}).webp({quality: 78}).toFile(join(refs, name.replace('.jpg', '.webp')));
  }
  // 清单留在临时目录，静态页只取首屏所需的五张小图。
  await writeFile(join(staging, 'opening-images.json'), JSON.stringify(previews));
}
