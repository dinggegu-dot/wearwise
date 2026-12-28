import { afterEach, expect, it, vi } from 'vitest';
import { removeBiRefNetBackground } from '@/modules/media/birefnet-background-remover';

const mocked = vi.hoisted(() => {
  const bytes = new Uint8Array([2,3,5,7]);
  const download = vi.fn().mockResolvedValueOnce(bytes).mockRejectedValue(new Error('模拟断网'));
  const release = vi.fn(async()=>{});
  const tensor = {data:new Float32Array(512*512), dispose:vi.fn()};
  const cpu = vi.fn(async()=>({ mask:tensor }));
  const gpu = vi.fn().mockRejectedValue(new Error('模拟 WebGPU 首次推理失败'));
  const start = vi.fn(async(model:Uint8Array, opts:{executionProviders:string[]})=>({
    inputNames:['input_image'], outputNames:['mask'], release,
    run:opts.executionProviders[0]==='webgpu' ? gpu : cpu
  }));
  return {download, bytes, gpu, cpu, release, tensor, start};
});
vi.mock('@/modules/media/model-download',()=>({ downloadWeights:mocked.download }));
vi.mock('onnxruntime-web/wasm',()=>({
  InferenceSession:{create:mocked.start}, env:{wasm:{}}, Tensor:class {dispose() {}}
}));
vi.mock('onnxruntime-web/webgpu',()=>({
  InferenceSession:{create:mocked.start}, env:{wasm:{}}, Tensor:class {dispose() {}}
}));

afterEach(()=>{ vi.unstubAllGlobals(); vi.useRealTimers(); });

it('首轮 WebGPU 推理失败时改用 CPU，复用校验过的模型，随后离线仍可处理下一张',async()=>{
  vi.useFakeTimers();
  vi.stubGlobal('navigator',{gpu:{}});
  const context={
    drawImage:vi.fn(),getImageData:()=>({data:new Uint8ClampedArray(512*512*4)}),
    createImageData:()=>({data:new Uint8ClampedArray(512*512*4)}),putImageData:vi.fn(),fillRect:vi.fn()
  };
  vi.stubGlobal('document',{createElement:()=>({getContext:()=>context})});
  const photo={} as CanvasImageSource;
  for (let i=0;i<2;i++) {
    const result=await removeBiRefNetBackground(photo,64,64);
    expect(result.backend).toBe('wasm');
  }
  expect(mocked.download).toHaveBeenCalledTimes(1);
  expect(mocked.start).toHaveBeenCalledTimes(2);
  for(const call of mocked.start.mock.calls) expect(call[0]).toBe(mocked.bytes);
  expect(mocked.gpu).toHaveBeenCalledTimes(1);
  expect(mocked.cpu).toHaveBeenCalledTimes(2);
  expect(mocked.tensor.dispose).toHaveBeenCalledTimes(2);
  expect(mocked.release).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(mocked.release).toHaveBeenCalledTimes(2);
});
