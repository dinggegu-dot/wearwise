'use client';

import { useState, useRef } from 'react';
import { Download, FolderOpen, HardDrive } from 'lucide-react';
import type { createServices } from '@/composition';
import { useMode } from '@/composition/mode-provider';
import type { BackupSummary } from '@/shared/infrastructure/wardrobe-backup';
import { rotationOptions } from '@/modules/wear-log/analysis';
import { beijingDate } from '@/shared/domain/beijing-date';

export function LocalBackup({ services, onRestored }: {services:ReturnType<typeof createServices>; onRestored:()=>void}) {
  const { mode,setLocked } = useMode();
  const [pending,setPending] = useState<{ file:File; info:BackupSummary }>();
  const [working,setWorking] = useState(false);
  const [status,setStatus] = useState('');
  const [error,setError] = useState('');
  const chooser = useRef<HTMLInputElement>(null);
  const busy = useRef(false);
  async function run(task:()=>Promise<void>) {
    if (busy.current) return;
    busy.current = true; setWorking(true); setLocked(true); setStatus(''); setError('');
    try { await task(); }
    catch (e) { setError(e instanceof Error ? e.message : '文件处理失败，请重试。'); }
    finally { setWorking(false); setLocked(false); busy.current = false; }
  }
  async function download() {
    const data = await services.backup.exportFile();
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url; link.download = 'WearWise-' + beijingDate() + '.wearwise';
    link.click(); setTimeout(() => URL.revokeObjectURL(url),30000);
    setStatus('已生成本机备份，请检查浏览器下载列表。');
  }
  async function preview(file:File) {
    setPending(undefined);
    const info = await services.backup.preview(file);
    setPending({file,info});
  }
  async function restore() {
    if (!pending) return;
    await services.backup.restore(pending.file);
    setStatus('已恢复到真实衣橱。'); setPending(undefined);
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('wearwise-real'); channel.postMessage('wardrobeChanged'); channel.close();
    }
    onRestored();
  }
  const info = pending?.info;
  return <section className="ww-backup" id="local-backup">
    <div className="ww-section-label"><HardDrive size={19}/><h2>本机数据与备份</h2></div>
    {mode === 'demo' ? <p>当前使用示例衣橱。切换真实衣橱后，可以导出或恢复自己的数据。</p> : <>
      <p>衣物、照片、灵感、长期偏好、步行备注和穿着记录随浏览器保存。清理站点数据或更换设备前，请先导出。</p>
      <p>文件未加密，请妥善保管。单个文件上限 256 MB，不含密钥、推荐轮次、未提交草稿和临时参考图。只支持恢复到空的真实衣橱。</p>
      <div className="ww-actions">
        <button type="button" className="ww-secondary" disabled={working} onClick={() => void run(download)}><Download size={16}/>导出本机备份</button>
        <button type="button" className="ww-secondary" disabled={working} onClick={() => chooser.current?.click()}><FolderOpen size={16}/>选择备份文件</button>
        <input hidden type="file" accept=".wearwise" aria-label="导入本机备份" ref={chooser} onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ''; if (file) void run(() => preview(file));
        }}/>
      </div>
      {info && <div className="ww-backup-check"><strong>{beijingDate(info.exportedAt)} 的备份</strong>
        <p>{info.garments} 件衣物 · {info.inspirations} 条灵感 · {info.preferences} 条偏好 · {info.notes} 条步行备注 · {info.days} 天穿着记录</p>
        {info.rotation && <p>备份中的轮换方式为「{rotationOptions[info.rotation]}」。已在本机关闭穿着记忆时，恢复后仍保持关闭。</p>}
        <div className="ww-actions">
          <button className="ww-primary" type="button" disabled={working} onClick={() => void run(restore)}>确认恢复到空衣橱</button>
          <button className="ww-link" type="button" disabled={working} onClick={() => setPending(undefined)}>取消</button>
        </div>
      </div>}
      {working && <p role="status">正在核对文件和图片…</p>}
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </>}
  </section>;
}
