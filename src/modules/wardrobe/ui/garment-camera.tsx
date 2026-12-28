'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, RotateCcw } from 'lucide-react';
import { Sheet } from '@/shared/ui/sheet';
import { BlobImage } from './wardrobe-fields';

export function GarmentCamera({disabled,onUse,cloud}:{disabled:boolean;onUse:(file:File)=>void;cloud:boolean}) {
  const [open,setOpen] = useState(false);
  const [ready,setReady] = useState(false);
  const [error,setError] = useState('');
  const [preview,setPreview] = useState<File>();
  const [working,setWorking] = useState(false);
  const video=useRef<HTMLVideoElement>(null);
  const input=useRef<HTMLInputElement>(null);
  const stream=useRef<MediaStream|undefined>(undefined);
  const ticket=useRef(0);
  const stop = useCallback(()=>{
    ticket.current++;
    stream.current?.getTracks().forEach(track=>track.stop());
    stream.current=undefined;
    if (video.current) video.current.srcObject=null;
  },[]);
  const close=useCallback(()=>{
    stop(); setOpen(false);setReady(false);setPreview(undefined);setError('');setWorking(false);
  },[stop]);
  useEffect(()=>{
    const pause=()=>{if(document.hidden)close();};
    document.addEventListener('visibilitychange',pause);window.addEventListener('pagehide',close);
    return ()=>{stop();document.removeEventListener('visibilitychange',pause);window.removeEventListener('pagehide',close);};
  },[close,stop]);
  async function start() {
    stop();setOpen(true);setWorking(false);setPreview(undefined);setError('');setReady(false);
    const call=++ticket.current;
    if (!navigator.mediaDevices?.getUserMedia) {setError('此浏览器未提供相机预览。可以调用系统拍照或从相册选择。');return;}
    try {
      const active=await navigator.mediaDevices.getUserMedia({
        video:{facingMode:{ideal:'environment'},width:{ideal:1920},height:{ideal:1920}},audio:false
      });
      if (ticket.current!==call) {active.getTracks().forEach(track=>track.stop());return;}
      stream.current=active;
      // 用户切到后台、拔掉相机或关闭弹窗时，不能让迟到的媒体流继续采集。
      active.getVideoTracks()[0]?.addEventListener('ended',()=>{
        if (ticket.current===call) { stop(); setReady(false); setError('相机已断开，请重试或选择照片。'); }
      },{once:true});
      if (!video.current) await new Promise<void>(done=>requestAnimationFrame(()=>done()));
      if (ticket.current!==call) return;
      const el=video.current;
      if (!el) throw new Error('无法启动预览');
      el.srcObject=active;
      await el.play();
      if(call===ticket.current) setReady(true);
    } catch(cause) {
      if (ticket.current!==call) return;
      stop();
      setError(cause instanceof DOMException && cause.name==='NotAllowedError' ?
        '未获得相机权限。可在浏览器中允许相机，或从相册选择。' : '暂时无法打开相机。请检查设备或从相册选择。');
    }
  }
  async function capture() {
    const el=video.current;
    if (!ready || !el || working) return;
    if (!el.videoWidth || !el.videoHeight) { setError('画面尚未就绪，请稍后再试。'); return; }
    setWorking(true);
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,2048/Math.max(el.videoWidth,el.videoHeight));
    canvas.width=Math.round(el.videoWidth*scale);canvas.height=Math.round(el.videoHeight*scale);
    const call=ticket.current;
    try {
      const ctx=canvas.getContext('2d');
      if(!ctx) throw new Error();
      ctx.drawImage(el,0,0,canvas.width,canvas.height);
      const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
      if(call!==ticket.current) return;
      if(!blob?.size) throw new Error();
      setPreview(new File([blob],'wearwise-photo.jpg',{type:'image/jpeg'}));
      setReady(false);stop();
    } catch { if (ticket.current===call) setError('照片未能保存，请重试或改用相册。'); }
    finally {setWorking(false);}
  }
  return <>
    <button type="button" className="shoot-button" disabled={disabled} onClick={()=>void start()}><Camera size={17}/>拍照入库</button>
    <input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden aria-label="系统相机拍照"
      ref={input} onChange={event=>{
        const file=event.target.files?.[0];event.target.value='';
        if (file) {stop(); setReady(false); setError(''); setOpen(true);setPreview(file);}
      }}/>
    {open && <Sheet title="拍摄一件衣物" close={close}>
      <div className="camera-capture">
        <p>平铺或挂起单件衣物，尽量拍全领口、下摆或鞋尖。</p>
        {preview ? <BlobImage blob={preview} alt="待确认的拍照预览"/> :
          <video ref={video} muted playsInline autoPlay aria-label="相机预览" hidden={!!error&&!ready}/>}
        {error && <p role="alert">{error}</p>}
        {!error && !preview && !ready && <p role="status">请允许浏览器访问相机，随时可以取消。</p>}
        <p className="muted">{cloud?'使用照片后可框选目标，确认范围后发送给 OpenRouter，可能产生费用。':'照片只在本机处理。首次使用白底与识别模型合计约 188 MB。'}</p>
        <div className="ww-actions">
          {preview ? <button type="button" className="ww-primary" onClick={()=>{onUse(preview);close();}}>{cloud?'使用照片并继续':'使用照片并识别'}</button> :
            <button type="button" className="ww-primary" onClick={()=>void capture()} disabled={!ready||working}>拍下照片</button>}
          {(preview || error) && <button type="button" className="ww-secondary" onClick={()=>void start()}><RotateCcw size={14}/>{preview?'重拍':'重试相机'}</button>}
          {!preview && <button type="button" className="ww-link" onClick={()=>{stop();setReady(false);setError('可重新启动预览，或用系统相机拍照。');input.current?.click();}}>系统拍照或相册</button>}
        </div>
      </div>
    </Sheet>}
  </>;
}
