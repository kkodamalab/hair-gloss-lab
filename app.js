'use strict';
const $=id=>document.getElementById(id), colors=['#56b4e9','#e69f00','#009e73','#f0e442','#cc79a7','#d55e00','#aaaaFF','#ffffff','#80dddd'];
const scenes=Array.from({length:9},(_,i)=>({name:String.fromCharCode(65+i),gray:true,visible:true}));let count=2, sources=[],current=null;
const message=t=>$('status').textContent=t;
const maskHeightFraction=()=>Number($('maskHeight').value)/100;
const button=(label,fn,parent)=>{let b=document.createElement('button');b.textContent=label;b.onclick=fn;parent.append(b);return b};
const hairColumns=Object.keys(hairMetrics({}));
function clearComparisons(){
 window.sizeComparison=window.commonComparison=window.commonPatchRows=null;
 $('sizeResults').replaceChildren();
 $('commonResults').replaceChildren();
}
function maskChanged(s){
 s.metrics=hairMetrics(s);
 clearComparisons();
 invalidate(s);
}
function resetAnalysis(s){updateLight(s);s.result=null;s.roiCanvas=null}
function invalidate(s){resetAnalysis(s);renderResults();if(s.roiInfo)updateRoiInfo(s)}
function updateRoiInfo(s){if(!s.roiInfo)return;const r=s.roi;s.roiInfo.textContent=r?`ROI: x=${r.x}, y=${r.y}, ${r.w} × ${r.h} px（面積 ${r.w*r.h} px²） / 解析出力 ${$('resolution').value} × ${$('resolution').value} px`:'ROI: 未設定（解析時は画像中央の正方形を使用）'}
function canvas(w,h){let c=document.createElement('canvas');c.width=w;c.height=h;return c}
function mono(c){let ctx=c.getContext('2d'),im=ctx.getImageData(0,0,c.width,c.height);for(let i=0;i<im.data.length;i+=4){let y=luminance8(im.data,i);im.data[i]=im.data[i+1]=im.data[i+2]=y;im.data[i+3]=255}ctx.putImageData(im,0,0);return im}

// Hair mask: dark connected component in upper image; manual brush correction.
// The mask is for selecting an interior square ROI, not for zero-masking FFT input.
function hairMaskAuto(frame,heightFraction=0.83){
 if(!Number.isFinite(heightFraction)||heightFraction<=0||heightFraction>1)throw Error('毛髪抽出の高さは1〜100%で指定してください');
 const w=frame.width,h=frame.height,ctx=frame.getContext('2d'),d=ctx.getImageData(0,0,w,h).data;
 const lum=new Uint8Array(w*h),hist=new Uint32Array(256);
 for(let i=0;i<lum.length;i++){const j=i*4;let v=Math.round(.2126*d[j]+.7152*d[j+1]+.0722*d[j+2]);lum[i]=v;hist[v]++}
 // Otsu threshold capped to avoid including gray clothing.
 let sum=0,total=w*h;for(let k=0;k<256;k++)sum+=k*hist[k];
 let b=0,wb=0,best=0,thr=110;
 for(let k=0;k<256;k++){wb+=hist[k];if(!wb||wb===total)continue;b+=k*hist[k];let m0=b/wb,m1=(sum-b)/(total-wb),score=wb*(total-wb)*(m0-m1)**2;if(score>best){best=score;thr=k}}
 thr=Math.max(35,Math.min(135,thr));
 const candidate=new Uint8Array(total),seen=new Uint8Array(total),queue=new Int32Array(total);
 const maxY=Math.min(h,Math.floor(h*heightFraction));
 for(let y=0;y<maxY;y++)for(let x=0;x<w;x++){let i=y*w+x;candidate[i]=lum[i]<thr?1:0}
 let bestComponent=[],bestScore=-1;
 // Connected components, prefer upper-central region to avoid dark clothing.
 for(let y=0;y<maxY;y++)for(let x=0;x<w;x++){
  let idx=y*w+x;if(!candidate[idx]||seen[idx])continue;
  let head=0,tail=1,top=y,minX=x,maxX=x;queue[0]=idx;seen[idx]=1;
  while(head<tail){let v=queue[head++],vx=v%w,vy=(v/w)|0;top=Math.min(top,vy);minX=Math.min(minX,vx);maxX=Math.max(maxX,vx);
   for(let q of [v-1,v+1,v-w,v+w]){if(q<0||q>=total||seen[q]||!candidate[q])continue;let qx=q%w,qy=(q/w)|0;if(Math.abs(qx-vx)+Math.abs(qy-vy)!==1)continue;seen[q]=1;queue[tail++]=q}}
  const center=(minX+maxX)/2,score=tail*(top<h*.55?1:0.1)*(Math.abs(center-w/2)<w*.32?1:.25);
  if(score>bestScore){bestScore=score;bestComponent=Array.from(queue.subarray(0,tail))}}
 const mask=new Uint8Array(total);for(const i of bestComponent)mask[i]=1;
 return {mask,w,h,threshold:thr};
}
function maskBrush(s,x,y,add,radius){
 if(!s.hairMask)return;const {mask,w,h}=s.hairMask,r=Math.max(2,radius),x0=Math.max(0,Math.floor(x-r)),x1=Math.min(w-1,Math.ceil(x+r)),y0=Math.max(0,Math.floor(y-r)),y1=Math.min(h-1,Math.ceil(y+r));
 for(let yy=y0;yy<=y1;yy++)for(let xx=x0;xx<=x1;xx++)if((xx-x)**2+(yy-y)**2<=r*r)mask[yy*w+xx]=add?1:0;
}
function toggleMaskGridCell(s,x,y,side){
 if(!s.hairMask)return;
 const {mask,w,h}=s.hairMask;
 const gx=Math.floor(x/side)*side,gy=Math.floor(y/side)*side;
 if(gx<0||gy<0||gx+side>w||gy+side>h)return;
 let on=0;
 for(let yy=gy;yy<gy+side;yy++)for(let xx=gx;xx<gx+side;xx++)on+=mask[yy*w+xx];
 const next=on<side*side/2?1:0;
 for(let yy=gy;yy<gy+side;yy++)mask.fill(next,yy*w+gx,yy*w+gx+side);
}
function maskInteriorSquare(s,n){
 const {mask,w,h}=s.hairMask;
 const inset=Math.max(4,Math.round(Math.min(w,h)*.015));
 // DP: largest square entirely inside the binary mask.
 const prev=new Uint32Array(w+1),cur=new Uint32Array(w+1);let best=0,bx=0,by=0;
 for(let y=0;y<h;y++){cur.fill(0);for(let x=0;x<w;x++)if(mask[y*w+x]){
  const v=1+Math.min(prev[x],prev[x+1],cur[x]);cur[x+1]=v;
  if(v>best){best=v;bx=x-v+1;by=y-v+1}
 }prev.set(cur)}
 const sz=Math.floor(n);
 if(best<sz+2*inset)throw Error('毛髪内に'+sz+'×'+sz+'pxのROIが収まりません（最大 '+Math.max(0,best-2*inset)+'px）。解像度を下げるか手動調整してください。');
 const cx=bx+best/2,cy=by+best/2;
 s.roi={x:Math.round(cx-sz/2),y:Math.round(cy-sz/2),w:sz,h:sz};
 invalidate(s);draw(s);
}
function downloadMask(s,name){
 if(!s.hairMask)return;let {mask,w,h}=s.hairMask,c=canvas(w,h),ctx=c.getContext('2d'),im=ctx.createImageData(w,h);
 for(let i=0;i<mask.length;i++){let j=i*4, v=mask[i]?255:0;im.data[j]=im.data[j+1]=im.data[j+2]=v;im.data[j+3]=255}
 ctx.putImageData(im,0,0);saveCanvas(c,name);
}

function heatStats(){
 const key=$('heatMetric')?.value==='D'?'dbc':'psd';
 const values=scenes.slice(0,count).flatMap(s=>s.result?.patches?.map(p=>p[key].value)||[]).filter(Number.isFinite);
 return {key,lo:values.length?Math.min(...values):null,hi:values.length?Math.max(...values):null};
}
function heatLegend(){
 const el=$('heatLegend');if(!el)return;
 const {key,lo,hi}=heatStats();
 if(lo===null){el.textContent='ヒートマップ：解析後に共通数値スケールを表示します';return}
 el.replaceChildren();
 const label=document.createElement('span');label.textContent=(key==='psd'?'PSD β':'DBC D')+'：全シーン共通スケール　';
 const min=document.createElement('strong');min.textContent=lo.toFixed(4);
 const bar=document.createElement('span');bar.style.cssText='display:inline-block;vertical-align:middle;width:210px;height:15px;margin:0 9px;background:linear-gradient(to right,hsl(220,90%,50%),hsl(165,90%,50%),hsl(110,90%,50%),hsl(55,90%,50%),hsl(0,90%,50%));border:1px solid #aab;';
 const max=document.createElement('strong');max.textContent=hi.toFixed(4);
 const note=document.createElement('span');note.textContent='　斜線枠：マスクに一部重なるが採用されなかったパッチ';
 el.append(label,min,bar,max,note);
}
function drawSceneLegend(s){
 const c=s.legendCanvas;if(!c)return;
 const ctx=c.getContext('2d'),{key,lo,hi}=heatStats();
 c.width=720;c.height=76;ctx.clearRect(0,0,c.width,c.height);
 ctx.fillStyle='#dcecff';ctx.font='bold 17px sans-serif';
 ctx.fillText((key==='psd'?'PSD β':'DBC D')+'  |  A/B・全シーン共通スケール',12,22);
 if(lo===null){ctx.font='14px sans-serif';ctx.fillText('解析後に数値目盛りを表示',12,51);return}
 const x=45,y=34,w=610,h=15;
 const grad=ctx.createLinearGradient(x,0,x+w,0);
 for(let i=0;i<=20;i++){const t=i/20;grad.addColorStop(t,'hsl('+Math.round(220-220*t)+',90%,50%)')}
 ctx.fillStyle=grad;ctx.fillRect(x,y,w,h);
 ctx.strokeStyle='#dcecff';ctx.strokeRect(x,y,w,h);
 ctx.font='13px sans-serif';ctx.textAlign='center';ctx.fillStyle='#dcecff';
 for(let i=0;i<=4;i++){let t=i/4,px=x+t*w;ctx.beginPath();ctx.moveTo(px,y+h);ctx.lineTo(px,y+h+5);ctx.stroke();ctx.fillText((lo+(hi-lo)*t).toFixed(3),px,y+h+21)}
 ctx.textAlign='left';
}
function draw(s,options={}){
 let c=s.display,f=s.frame;if(!f)return;c.width=f.width;c.height=f.height;
 if(!options.export && !s.editMask && s.light && $('lightPreview').checked){
  overlayLight(s,c,$('lightLayer').value);drawSceneLegend(s);return;
 }
 const ctx=c.getContext('2d');ctx.drawImage(f,0,0);if(s.gray)mono(c);
 if(s.hairMask){let {mask,w,h}=s.hairMask,overlay=canvas(w,h),ox=overlay.getContext('2d'),im=ox.createImageData(w,h);
 for(let i=0;i<mask.length;i++){let j=i*4;if(mask[i]){im.data[j]=0;im.data[j+1]=220;im.data[j+2]=180;im.data[j+3]=s.editMask?115:65}else if(s.editMask){im.data[j]=230;im.data[j+1]=30;im.data[j+2]=95;im.data[j+3]=75}}
 ox.putImageData(im,0,0);ctx.drawImage(overlay,0,0)}
 if(s.result?.patches){
 const {key,lo,hi}=heatStats();ctx.lineWidth=Math.max(1,c.width/700);
 if($('showRejectedPatches')?.checked&&s.hairMask){
 const side=Number(s.result.patchSize||$('patchSize').value);
 const step=Math.max(1,Number(s.result.patchStep)||Math.floor(side*(1-Number($('patchOverlap').value)/100)));
 const {mask,w,h}=s.hairMask;
 const prefix=new Uint32Array((w+1)*(h+1));
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)prefix[(y+1)*(w+1)+x+1]=mask[y*w+x]+prefix[y*(w+1)+x+1]+prefix[(y+1)*(w+1)+x]-prefix[y*(w+1)+x];
 ctx.save();ctx.strokeStyle='rgba(255,105,105,.65)';ctx.setLineDash([Math.max(2,c.width/200),Math.max(2,c.width/200)]);
 for(let y=0;y+side<=h;y+=step)for(let x=0;x+side<=w;x+=step){
 const a=y*(w+1)+x,b=a+side,d=(y+side)*(w+1)+x+side,cc=(y+side)*(w+1)+x;
 const pixels=prefix[d]-prefix[b]-prefix[cc]+prefix[a];
 if(pixels>0&&pixels<side*side)ctx.strokeRect(x,y,side,side);
 }
 ctx.restore();
 }
 for(const item of s.result.patches){
 const r=item.roi,v=item[key].value;
 if(!Number.isFinite(v)){ctx.strokeStyle='#999';ctx.strokeRect(r.x,r.y,r.w,r.h);continue}
 const t=Math.max(0,Math.min(1,(v-lo)/((hi-lo)||1))),hue=Math.round(220-220*t);
 ctx.fillStyle='hsla('+hue+',90%,50%,0.25)';ctx.fillRect(r.x,r.y,r.w,r.h);
 ctx.strokeStyle='hsla('+hue+',90%,60%,0.8)';ctx.strokeRect(r.x,r.y,r.w,r.h);
 }
 }
 if(s.editMask&&s.maskEditMode==='grid'&&s.hairMask&&!options.export){
 const side=Number($('patchSize').value),{mask,w,h}=s.hairMask;
 ctx.save();ctx.lineWidth=Math.max(1,c.width/800);
 for(let y=0;y+side<=h;y+=side)for(let x=0;x+side<=w;x+=side){
 let selected=0;for(let yy=y;yy<y+side;yy++)for(let xx=x;xx<x+side;xx++)selected+=mask[yy*w+xx];
 if(selected===0){ctx.strokeStyle='rgba(255,110,110,.85)';ctx.setLineDash([5,3])}
 else if(selected===side*side){ctx.strokeStyle='rgba(0,255,180,.9)';ctx.setLineDash([])}
 else{ctx.strokeStyle='rgba(255,215,0,.95)';ctx.setLineDash([3,2])}
 ctx.strokeRect(x+.5,y+.5,side-1,side-1);
 }ctx.restore();
 }
 if(s.roi){let r=s.roi;ctx.strokeStyle='#00ffb3';ctx.lineWidth=Math.max(2,c.width/250);ctx.strokeRect(r.x,r.y,r.w,r.h)}
 if(s.editMask&&s.hairMask&&!options.export){ctx.save();ctx.fillStyle='rgba(5,12,25,.8)';ctx.fillRect(6,6,Math.min(c.width-12,345),31);ctx.fillStyle='#fff';ctx.font='bold 14px sans-serif';ctx.fillText(s.maskEditMode==='grid'?'クリックでマスをON/OFF（緑／赤）':'緑＝選択済み ／ 赤＝未選択（ブラシ編集）',13,27);ctx.restore()}
 drawSceneLegend(s);
}

function render(){ $('scenes').replaceChildren();scenes.slice(0,count).forEach((s,i)=>{let p=document.createElement('div');p.className='panel';$('scenes').append(p);let title=document.createElement('h3');title.textContent=String.fromCharCode(65+i);p.append(title);let name=document.createElement('input');name.value=s.name;name.setAttribute('aria-label','シーン名');name.oninput=()=>{s.name=name.value;renderResults()};p.append(name);button('現在の入力を登録',()=>{try{let src=current?.type==='video'?$('video'):$('image');if(!current||!src.complete&&current.type==='image'||current.type==='video'&&(src.readyState<2||src.seeking))throw Error('入力の読み込み／シーク完了を待ってください');let w=src.videoWidth||src.naturalWidth,h=src.videoHeight||src.naturalHeight;if(!w||!h)throw Error('画像をデコードできません');s.frame=canvas(w,h);let ctx=s.frame.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,w,h);ctx.drawImage(src,0,0);s.file=current.file.name;s.time=current.type==='video'?src.currentTime:null;s.roi=null;s.hairMask=null;maskChanged(s);draw(s)}catch(e){message(e.message)}},p);let g=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.checked=s.gray;check.onchange=()=>{s.gray=check.checked;draw(s)};g.append(check,'モノクロ表示');p.append(g);let vis=document.createElement('input');vis.type='checkbox';vis.checked=s.visible;vis.onchange=()=>{s.visible=vis.checked;renderResults()};p.append(vis,'曲線表示');button('ROI解除',()=>{s.roi=null;invalidate(s);draw(s)},p);button('削除',()=>{s.frame=null;s.roi=null;s.hairMask=null;maskChanged(s);render()},p);button('次と入れ替え',()=>{let j=(i+1)%count;[scenes[i],scenes[j]]=[scenes[j],scenes[i]];clearComparisons();render();renderResults()},p);let maskbar=document.createElement('div');maskbar.className='controls';p.append(maskbar);
 button('毛髪を自動抽出',()=>{if(!s.frame)return message('先に画像を登録してください');s.hairMask=hairMaskAuto(s.frame,maskHeightFraction());s.editMask=false;edit.checked=false;maskChanged(s);draw(s);message('緑の領域を確認し、必要に応じてブラシで修正してください')},maskbar);
 let edit=document.createElement('input');edit.type='checkbox';edit.checked=!!s.editMask;edit.onchange=()=>{s.editMask=edit.checked;draw(s)};maskbar.append(Object.assign(document.createElement('label'),{textContent:'マスク編集'}));maskbar.lastChild.prepend(edit);
 let editType=document.createElement('select');editType.add(new Option('マスをクリック ON/OFF','grid'));editType.add(new Option('ブラシで追加・削除','brush'));editType.value=s.maskEditMode||'grid';s.maskEditMode=editType.value;editType.onchange=()=>{s.maskEditMode=editType.value;draw(s)};maskbar.append(editType);
 let mode=document.createElement('select');mode.add(new Option('領域を追加','add'));mode.add(new Option('領域を削除','erase'));maskbar.append(mode);
 let radius=document.createElement('input');radius.type='range';radius.min='3';radius.max='90';radius.value='20';radius.title='ブラシ半径（元画像px）';maskbar.append(radius);
 button('毛髪内に正方形ROI',()=>{try{if(!s.hairMask)throw Error('先に毛髪を抽出してください');maskInteriorSquare(s,+$('resolution').value)}catch(e){message(e.message)}},maskbar);
 button('マスクPNG',()=>downloadMask(s,String.fromCharCode(65+i)+'_hair_mask.png'),maskbar);
 let info=document.createElement('div');info.style.cssText='margin:8px 0;color:#d9efff;font-size:14px';s.roiInfo=info;p.append(info);updateRoiInfo(s);let c=canvas(640,360);s.display=c;p.append(c);let legendCanvas=canvas(720,76);legendCanvas.style.cssText='display:block;width:100%;max-width:720px;height:auto;margin:4px 0 12px';legendCanvas.setAttribute('role','img');legendCanvas.setAttribute('aria-label','PSD βまたはDBC Dの全シーン共通数値凡例');s.legendCanvas=legendCanvas;p.append(legendCanvas);mountLight(s,p,i);let start;const point=e=>{let r=c.getBoundingClientRect();return {x:Math.max(0,Math.min(c.width,(e.clientX-r.left)*c.width/r.width)),y:Math.max(0,Math.min(c.height,(e.clientY-r.top)*c.height/r.height))}};c.onpointerdown=e=>{if(!s.frame)return;start=point(e);c.setPointerCapture(e.pointerId);if(s.editMask&&s.hairMask){if(s.maskEditMode==='grid'){toggleMaskGridCell(s,start.x,start.y,+$('patchSize').value);start=null}else{maskBrush(s,start.x,start.y,mode.value==='add',+radius.value)}maskChanged(s);draw(s)}};c.onpointermove=e=>{if(!start)return;let q=point(e);if(s.editMask&&s.hairMask){if(s.maskEditMode==='grid')return;maskBrush(s,q.x,q.y,mode.value==='add',+radius.value);maskChanged(s);draw(s);return}let z=Math.min(Math.abs(q.x-start.x),Math.abs(q.y-start.y));s.roi={x:Math.round(Math.min(start.x,q.x)),y:Math.round(Math.min(start.y,q.y)),w:Math.floor(z),h:Math.floor(z)};if(q.x<start.x)s.roi.x=Math.round(start.x-z);if(q.y<start.y)s.roi.y=Math.round(start.y-z);invalidate(s);draw(s)};c.onpointerup=c.onpointercancel=()=>{start=null;draw(s)};draw(s);updateRoiInfo(s);updateRoiInfo(s);if(s.roiCanvas){let preview=canvas(s.roiCanvas.width,s.roiCanvas.height);preview.getContext('2d').drawImage(s.roiCanvas,0,0);p.append('解析入力（保存PNGと同じ）',preview);button('ROI PNG',()=>s.roiCanvas&&saveCanvas(s.roiCanvas,String.fromCharCode(65+i)+'_roi.png'),p)}});renderHistograms()}
for(let i=2;i<=9;i++)$('count').add(new Option(String(i),String(i)));$('count').value=String(count);$('count').onchange=()=>{count=+$('count').value;render();renderResults()};$('gray').onchange=()=>{scenes.forEach(s=>s.gray=$('gray').checked);render()};$('resolution').onchange=()=>{scenes.forEach(invalidate);render()};
$('files').onchange=e=>{for(let file of e.target.files){let type=file.type.startsWith('video/')||/\.(mov|mp4|m4v|webm)$/i.test(file.name)?'video':'image';sources.push({file,type,url:URL.createObjectURL(file)});$('source').add(new Option(file.name,sources.length-1))}if(sources.length)loadSource(+$('source').value)};
function loadSource(i){current=sources[i];$('video').pause();$('video').removeAttribute('src');$('image').removeAttribute('src');$('video').hidden=current.type!=='video';$('image').hidden=current.type!=='image';$(current.type).src=current.url;message('読み込み中: '+current.file.name)}
$('source').onchange=()=>loadSource(+$('source').value);$('image').onload=()=>message('画像読み込み完了。各シーンへ登録してください。');$('video').onloadeddata=()=>message('動画読み込み完了。再生・シーク後に登録してください。');for(let id of ['image','video'])$(id).onerror=()=>message('このブラウザではデコードできません。HEICはPNG/JPEG、HEVCのMOVはH.264 MP4などへ変換してください。');
$('run').onclick=()=>{let errors=[];const mode=$('analysisMode').value;for(let [i,s] of scenes.slice(0,count).entries()){resetAnalysis(s);if(!s.frame)continue;try{let n=+$('resolution').value;const result=mode==='single'?runSingleMode(s,n):mode==='patch'?runPatchMode(s,n):runMaskMode(s,n);s.roiCanvas=result.roiCanvas||null;s.result={file:s.file,time:s.time,resolution:result.analysisN||n,mode,...result};}catch(e){errors.push(String.fromCharCode(65+i)+': '+e.message)}}render();renderResults();message(errors.length?errors.join(' / '):'解析完了（'+$('analysisMode').selectedOptions[0].text+'）。')};

function graph(id){let c=$(id),x=c.getContext('2d');x.fillStyle='#0d1a2b';x.fillRect(0,0,c.width,c.height);let entries=scenes.slice(0,count).map((s,i)=>({s,i,r:s.result?.[id]})).filter(o=>o.r&&o.s.visible),points=entries.flatMap(o=>o.r.points);if(!points.length)return;let xs=points.map(p=>p[0]),ys=points.map(p=>p[1]),a=Math.min(...xs),b=Math.max(...xs),d=Math.min(...ys),e=Math.max(...ys);let px=v=>75+(v-a)/(b-a||1)*690,py=v=>360-(v-d)/(e-d||1)*250;x.strokeStyle='#52657d';x.strokeRect(75,110,690,250);x.font='12px sans-serif';x.fillStyle='white';for(let j=0;j<=4;j++){let xx=a+(b-a)*j/4,yy=d+(e-d)*j/4;x.fillText((10**xx).toPrecision(3),px(xx)-15,385);x.fillText((10**yy).toPrecision(3),5,py(yy))}x.fillText(id==='psd'?'frequency (cycles/pixel) / power — log axes':'1/r / N(r) — log axes',75,420);entries.forEach(({s,i,r},j)=>{x.strokeStyle=x.fillStyle=colors[i];x.setLineDash([]);x.beginPath();r.points.forEach(([u,v],k)=>k?x.lineTo(px(u),py(v)):x.moveTo(px(u),py(v)));x.stroke();if($('fits').checked&&r.fit.slope!==null){x.setLineDash([6,4]);x.beginPath();r.fitRange.forEach((u,k)=>k?x.lineTo(px(u),py(r.fit.slope*u+r.fit.intercept)):x.moveTo(px(u),py(r.fit.slope*u+r.fit.intercept)));x.stroke()}if($('legend').checked)x.fillText(String.fromCharCode(65+i)+' '+s.name,75+(j%3)*235,20+Math.floor(j/3)*25)});x.setLineDash([])}
const fmt=v=>Number.isFinite(v)?v.toFixed(4):'—';function renderResults(){renderHistograms();drawComparison();heatLegend();scenes.slice(0,count).forEach(s=>{if(s.display&&s.frame)draw(s);else drawSceneLegend(s)});$('results').replaceChildren();scenes.slice(0,count).forEach((s,i)=>{let tr=document.createElement('tr'),r=s.result;for(let v of [String.fromCharCode(65+i)+' '+s.name,s.file? s.file+(s.time===null?'':' @ '+s.time.toFixed(3)+'s'):'未登録',fmt(r?.psd.value),fmt(r?.psd.fit.r2),fmt(r?.dbc.value),fmt(r?.dbc.fit.r2),r?.mode||'—',r?.patchCount??'—',fmt(r?.psdSD),fmt(r?.dbcSD),
 s.metrics?.hair_area_px2??'—',fmt(s.metrics?.hair_area_ratio_pct),
 s.metrics?.hair_width_px??'—',fmt(s.metrics?.hair_width_ratio_pct),
 ...lightCells(s)]){let td=document.createElement('td');td.textContent=v;tr.append(td)}$('results').append(tr)});graph('psd');graph('dbc');let c=$('metrics'),x=c.getContext('2d');x.fillStyle='#0d1a2b';x.fillRect(0,0,c.width,c.height);x.font='14px sans-serif';scenes.slice(0,count).forEach((s,i)=>{x.fillStyle=colors[i];x.fillText(String.fromCharCode(65+i),25+i*108,25);['psd','dbc'].forEach((k,j)=>{let v=s.result?.[k]?.value;x.fillText((j?'D ':'β ')+fmt(v),25+i*108,55+j*110);if(Number.isFinite(v))x.fillRect(25+i*108,85+j*110,Math.min(90,Math.abs(v)*15),12)})})}
$('legend').onchange=$('fits').onchange=renderResults;
function save(name,data,type){let u=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),10000)}function saveCanvas(c,name){c.toBlob(b=>b&&save(name,b,'image/png'))}
$('maskHeight').addEventListener('input',()=>{$('maskHeightValue').textContent=$('maskHeight').value+'%'});
$('maskHeight').addEventListener('change',()=>message('抽出高さを'+$('maskHeight').value+'%に設定しました。既存のマスクは保持されます。変更を反映するには「毛髪を自動抽出」を再実行してください。動画時系列解析には新しい設定が適用されます。'));
$('heatMetric').onchange=()=>{heatLegend();scenes.forEach(s=>s.display&&draw(s))};$('showRejectedPatches').onchange=()=>scenes.forEach(s=>s.display&&draw(s));
$('compareSizes').onclick=()=>{const out=[];for(let [i,s] of scenes.slice(0,count).entries()){if(!s.frame||!s.hairMask)continue;try{for(const r of comparePatchSizes(s))out.push({scene:String.fromCharCode(65+i),...r,...s.metrics})}catch(e){message(String.fromCharCode(65+i)+': '+e.message)}}window.sizeComparison=out;const box=$('sizeResults');box.replaceChildren();if(!out.length)return message('比較対象がありません。毛髪マスクを確認してください');const table=document.createElement('table'),head=document.createElement('tr');for(const k of ['scene','size','patchCount','coverage','beta','betaSD','D','DSD','psdR2','dbcR2','dbcScales']){let th=document.createElement('th');th.textContent=k;head.append(th)}table.append(head);for(const r of out){let tr=document.createElement('tr');for(const k of ['scene','size','patchCount','coverage','beta','betaSD','D','DSD','psdR2','dbcR2','dbcScales']){let td=document.createElement('td');td.textContent=typeof r[k]==='number'?Number(r[k].toFixed(5)):r[k];tr.append(td)}table.append(tr)}box.append(table);message('64px・128pxを元解像度で比較しました。比較は同一スケール推定ではありません。')};
$('compareCommon').onclick=()=>{
 const out=[],patchRows=[],errors=[];
 for(let [i,s] of scenes.slice(0,count).entries()){
  if(!s.frame||!s.hairMask)continue;
  try{
   for(const r of commonPsdSizeComparison(s)){
    out.push({scene:String.fromCharCode(65+i),size:r.size,bandLow:r.bandLow,bandHigh:r.bandHigh,commonBeta:r.commonBeta,commonBetaSD:r.commonBetaSD,commonR2:r.commonR2,commonBins:r.commonBins,originalBeta:r.originalBeta,originalBetaSD:r.originalBetaSD,deltaBeta:r.deltaBeta,patchCount:r.patchCount,coverage:r.coverage,...s.metrics});
    r.patches.forEach((p,j)=>patchRows.push({scene:String.fromCharCode(65+i),size:r.size,patch:j+1,x:p.roi.x,y:p.roi.y,commonBeta:p.beta,commonR2:p.r2,bins:p.nBins,...s.metrics}));
   }
  }catch(e){errors.push(String.fromCharCode(65+i)+': '+e.message)}
 }
 window.commonComparison=out;window.commonPatchRows=patchRows;
 const box=$('commonResults');box.replaceChildren();
 if(out.length){
  const keys=['scene','size','commonBeta','commonBetaSD','commonR2','commonBins','originalBeta','deltaBeta','patchCount','coverage'];
  const t=document.createElement('table'),head=document.createElement('tr');
  for(const k of keys){let th=document.createElement('th');th.textContent=k;head.append(th)}t.append(head);
  for(const r of out){let tr=document.createElement('tr');for(const k of keys){let td=document.createElement('td');td.textContent=typeof r[k]==='number'?Number(r[k].toFixed(5)):r[k];tr.append(td)}t.append(tr)}box.append(t);
  const note=document.createElement('p');note.textContent='共通帯域 0.0625–0.25 cycles/pixel。64px・128pxは周波数ビン数と空間的な被覆が異なります。共通帯域βは各パッチの回帰傾きの平均です。';box.append(note);
 }
 message((out.length?'共通PSD帯域の再推定が完了しました。':'解析対象がありません。')+(errors.length?' '+errors.join(' / '):''));
};
$('saveCommon').onclick=()=>{
 const rows=window.commonComparison||[];if(!rows.length)return message('先に共通PSD帯域比較を実行してください');
 const keys=Object.keys(rows[0]);save('common-band-comparison.csv',csv([keys,...rows.map(r=>keys.map(k=>r[k]))]),'text/csv;charset=utf-8');
};
$('saveCommonPatches').onclick=()=>{
 const rows=window.commonPatchRows||[];if(!rows.length)return message('先に共通PSD帯域比較を実行してください');
 const keys=Object.keys(rows[0]);save('common-band-patches.csv',csv([keys,...rows.map(r=>keys.map(k=>r[k]))]),'text/csv;charset=utf-8');
};
$('saveSizes').onclick=()=>{const rows=window.sizeComparison||[];if(!rows.length)return message('先にサイズ比較を実行してください');const keys=Object.keys(rows[0]);save('size-comparison.csv',csv([keys,...rows.map(r=>keys.map(k=>r[k]))]),'text/csv;charset=utf-8')};
$('spatialCSV').onclick=()=>{const rows=[['scene','patch_id','center_x_normalized','center_y_normalized','x','y','beta','D',...hairColumns]];scenes.slice(0,count).forEach((s,i)=>patchSpatialRows(s.result,s.hairMask).forEach(r=>rows.push([String.fromCharCode(65+i),r.id,r.cx,r.cy,r.x,r.y,r.beta,r.D,...Object.values(s.metrics)])));save('spatial-patches.csv',csv(rows),'text/csv;charset=utf-8')};
function updateVideoPlan(){
 const mode=$('videoSamplingMode').value;
 $('videoStep').disabled=mode==='equal';$('videoDivisions').disabled=mode!=='equal';
 const start=+$('videoStart').value,end=+$('videoEnd').value,step=+$('videoStep').value,divisions=+$('videoDivisions').value;
 try{const times=videoSampleTimes(start,end,mode,step,divisions);$('videoPlan').textContent='抽出予定: '+times.map((t,i)=>(i===0?'A':i===times.length-1&&mode==='equal'?'B':'P'+i)+' '+t.toFixed(3)+'s').join(' / ')}
 catch(e){$('videoPlan').textContent=e.message}
}
for(const id of ['videoSamplingMode','videoStart','videoEnd','videoStep','videoDivisions'])$(id).addEventListener('change',updateVideoPlan);
$('markVideoA').onclick=()=>{const v=$('video');if(!current||current.type!=='video'||!Number.isFinite(v.currentTime))return message('動画を選択してください');$('videoStart').value=v.currentTime.toFixed(3);updateVideoPlan()};
$('markVideoB').onclick=()=>{const v=$('video');if(!current||current.type!=='video'||!Number.isFinite(v.currentTime))return message('動画を選択してください');$('videoEnd').value=v.currentTime.toFixed(3);updateVideoPlan()};
updateVideoPlan();
$('videoRun').onclick=async()=>{const btn=$('videoRun'),video=$('video');if(!current||current.type!=='video')return message('動画を選択してください');const start=+$('videoStart').value,end=+$('videoEnd').value,step=+$('videoStep').value,side=+$('patchSize').value;if(!(Number.isFinite(video.duration)&&start>=0&&end>start&&end<=video.duration))return message('動画の長さとA・B時刻を確認してください');let times;try{times=videoSampleTimes(start,end,$('videoSamplingMode').value,step,+$('videoDivisions').value)}catch(e){return message(e.message)}const videoSettings=$('lightOn').checked?lightOptions():null,videoFile=current.file.name;
 const frames=times.length;btn.disabled=true;const original=video.currentTime,rows=[];try{video.pause();for(let i=0;i<frames;i++){const t=times[i];await videoSeek(video,t);const frame=canvas(video.videoWidth,video.videoHeight);frame.getContext('2d').drawImage(video,0,0);const scene={frame,hairMask:hairMaskAuto(frame,maskHeightFraction())};const metrics={...hairMetrics(scene),file:videoFile};
 if(videoSettings){
  const light=analyzeLight(scene,'patch',videoSettings);
  for(const key of lightColumns)metrics[key]=light.values[key];
 }
 try{const r=runPatchMode(scene,side);rows.push({time:t,point:i===0?'A':i===frames-1&&$('videoSamplingMode').value==='equal'?'B':'P'+i,samplingMode:$('videoSamplingMode').value,patchCount:r.patchCount,beta:r.psd.value,betaSD:r.psdSD,D:r.dbc.value,DSD:r.dbcSD,maskArea:metrics.hair_area_px2,status:'ok',...metrics})}catch(e){rows.push({time:t,point:i===0?'A':i===frames-1&&$('videoSamplingMode').value==='equal'?'B':'P'+i,samplingMode:$('videoSamplingMode').value,patchCount:0,beta:null,betaSD:null,D:null,DSD:null,maskArea:metrics.hair_area_px2,status:e.message,...metrics})}message('動画解析 '+(i+1)+' / '+frames);await new Promise(resolve=>setTimeout(resolve,0))}window.videoRows=rows;$('videoPlan').textContent='抽出時刻: '+times.map((t,i)=>(i===0?'A':i===times.length-1&&$('videoSamplingMode').value==='equal'?'B':'P'+i)+' '+t.toFixed(3)+'s').join(' / ');const chart=$('temporalPlot'),ctx=chart.getContext('2d');ctx.clearRect(0,0,chart.width,chart.height);ctx.fillStyle='#0d1a2b';ctx.fillRect(0,0,chart.width,chart.height);const plot=(key,color,y0,y1)=>{const valid=rows.filter(r=>Number.isFinite(r[key]));if(!valid.length)return;const lo=Math.min(...valid.map(r=>r[key])),hi=Math.max(...valid.map(r=>r[key]));ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();valid.forEach((r,j)=>{const x=45+(r.time-start)/(end-start||1)*(chart.width-65),y=y1-(r[key]-lo)/(hi-lo||1)*(y1-y0);j?ctx.lineTo(x,y):ctx.moveTo(x,y)});ctx.stroke();ctx.fillStyle=color;ctx.fillText(key+' ['+lo.toFixed(3)+', '+hi.toFixed(3)+']',45,y0-5)};plot('beta','#56b4e9',35,160);plot('D','#e69f00',220,345);const summary=temporalSummary(rows,'beta'),ds=temporalSummary(rows,'D');$('videoSummary').textContent='解析 '+rows.length+'フレーム / 有効 '+summary.n+'フレーム。β 平均 '+fmt(summary.mean)+' SD '+fmt(summary.sd)+'、D 平均 '+fmt(ds.mean)+' SD '+fmt(ds.sd)+'。各フレームで自動抽出し直すためマスク品質の目視検証が必要です。'}catch(e){message('動画解析エラー: '+e.message)}finally{try{await videoSeek(video,original)}catch(e){}btn.disabled=false}};
$('videoCSV').onclick=()=>{const rows=window.videoRows||[];if(!rows.length)return message('先に動画解析を実行してください');const keys=Object.keys(rows[0]);save('video-time-series.csv',csv([keys,...rows.map(r=>keys.map(k=>r[k]))]),'text/csv;charset=utf-8')};
const metadata=(s,i)=>{let r=s.result,box=r.roi;return [String.fromCharCode(65+i),s.name,r.file,r.time,box.x,box.y,box.w,box.h,r.resolution,r.mode,r.patchCount??'',r.patchSize??'',r.patchStep??'',r.psdSD??'',r.dbcSD??'',r.maskPixels??'',r.maskCoverage??'',r.method??'',r.warning??'']};const base=['scene','name','file','time_seconds','roi_x','roi_y','roi_width','roi_height','resolution','mode','patch_count','patch_size','patch_step','beta_sd','D_sd','mask_pixels','mask_coverage','method','warning'];function csv(rows){
 // Extend scene exports once per row. Video rows carry their own frame snapshot.
 const header=rows[0];
 if(header[0]==='scene'){
  const extra=['name','file','time_seconds'].filter(k=>!header.includes(k));
  header.push(...extra,...lightColumns);
  for(const row of rows.slice(1)){
   const scene=scenes[row[0].charCodeAt(0)-65];
   const source={name:scene.name,file:scene.file,time_seconds:scene.time};
   row.push(...extra.map(k=>source[k]),...lightColumns.map(k=>scene.light?.values[k]));
  }
 }
 return rows.map(r=>r.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n')}
for(let kind of ['summary','psd','dbc'])button(kind+' CSV',()=>{let rows=[[...base,...(kind==='summary'?['beta','psd_r2','D','dbc_r2']:kind==='psd'?['frequency','power','used_in_fit']:['box_size','N','used_in_fit']),...hairColumns]];scenes.slice(0,count).forEach((s,i)=>{let r=s.result;
 if(!s.frame)return;
 const values=Object.values(s.metrics);
 if(!r){
  if(kind==='summary' && (s.hairMask||s.light)){
   const row=[String.fromCharCode(65+i),s.name,s.file,s.time];
   while(row.length<base.length+4)row.push(null);
   rows.push([...row,...values]);
  }
  return;
 }
 if(kind==='summary')rows.push([...metadata(s,i),r.psd.value,r.psd.fit.r2,r.dbc.value,r.dbc.fit.r2,...values]);else for(let [x,y] of r[kind].points)rows.push([...metadata(s,i),kind==='psd'?10**x:Math.round(r.resolution/10**x),kind==='psd'?10**y:Math.round(10**y),x>=Math.min(...r[kind].fitRange)-1e-12&&x<=Math.max(...r[kind].fitRange)+1e-12,...values])});save(kind+'.csv',csv(rows),'text/csv;charset=utf-8')},$('exports'));
button('パッチ別 CSV',()=>{const rows=[['scene','name','patch_id','x','y','width','height','beta','psd_r2','D','dbc_r2',...hairColumns]];scenes.slice(0,count).forEach((s,i)=>s.result?.patches?.forEach((z,j)=>rows.push([String.fromCharCode(65+i),s.name,j+1,z.roi.x,z.roi.y,z.roi.w,z.roi.h,z.psd.value,z.psd.fit.r2,z.dbc.value,z.dbc.fit.r2,...Object.values(s.metrics)])));save('patches.csv',csv(rows),'text/csv;charset=utf-8')},$('exports'));
button('設定・結果JSON',()=>save('analysis.json',JSON.stringify({version:'0.5',parameters:{luminance:'round(0.2126R+0.7152G+0.0722B)/255; encoded RGB, no linearization',window:'separable symmetric Hann',meanRemoval:'before window',fft:'unnormalized',radialBins:'floor(radius), 2 <= radius < N/2',psdFit:'4/N <= f <= 0.25',dbc:'s=2..N/4 dyadic; height=s/N; floor(max/height)-floor(min/height)+1',resize:'single ROI and exploratory mask only; patch analysis native N=patchSize'},scenes:scenes.slice(0,count).map((s,i)=>({id:String.fromCharCode(65+i),name:s.name,grayscaleDisplay:s.gray,...s.result}))},null,2),'application/json'),$('exports'));
button('ヒートマップPNG（全シーン）',()=>{const active=scenes.slice(0,count).filter(s=>s.frame&&s.result?.patches?.length);if(!active.length)return message('先にパッチ解析を実行してください');const metric=$('heatMetric').value==='D'?'D':'beta';for(const [i,s] of scenes.slice(0,count).entries()){if(!active.includes(s))continue;draw(s,{export:true});const out=canvas(s.display.width,s.display.height+s.legendCanvas.height),ctx=out.getContext('2d');ctx.fillStyle='#0b1a2d';ctx.fillRect(0,0,out.width,out.height);ctx.drawImage(s.display,0,0);ctx.drawImage(s.legendCanvas,0,s.display.height,Math.min(out.width,s.legendCanvas.width),s.legendCanvas.height);saveCanvas(out,String.fromCharCode(65+i)+'_heatmap_'+metric+'.png');draw(s)}},$('exports'));button('全ROI PNG',()=>scenes.slice(0,count).forEach((s,i)=>s.roiCanvas&&saveCanvas(s.roiCanvas,String.fromCharCode(65+i)+'_roi.png')),$('exports'));button('比較グラフ PNG',()=>['psd','dbc','metrics'].forEach(id=>saveCanvas($(id),id+'.png')),$('exports'));setupLight();render();renderResults();
