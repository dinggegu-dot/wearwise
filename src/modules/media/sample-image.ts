/** 在浏览器内提取平均色。忽略透明像素，解码失败时不生成虚构的颜色。 */
export async function sampleImageRGB(file: Blob): Promise<[number, number, number]> {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    throw new Error('当前浏览器无法解析图片，请更换浏览器后重试。');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('无法读取图片颜色，请更换图片后重试。');
    ctx.drawImage(bitmap, 0, 0, 24, 24);
    const { data } = ctx.getImageData(0, 0, 24, 24);
    let r = 0, g = 0, b = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count++;
    }
    if (!count) throw new Error('无法读取图片颜色，请更换图片后重试。');
    return [r / count, g / count, b / count];
  } finally {
    bitmap.close();
  }
}
