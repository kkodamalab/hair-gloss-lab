'use strict';
const lightLabels={
 mean_luminance:'平均輝度',sd_luminance:'輝度SD',highlight_mean:'ハイライト平均輝度',
 dark_mean:'暗部平均輝度',hd_ratio:'HD Ratio',hd_difference:'HD Difference',
 michelson_contrast:'Michelson Contrast',highlight_area_percent:'ハイライト面積率（%）'
};
const lightKeys=Object.keys(lightLabels);
const lightColumns=[...lightKeys,'highlight_percentile','dark_percentile','highlight_threshold',
 'highlight_pixel_count','dark_pixel_count','roi_valid_pixel_count','highlight_cutoff','dark_cutoff',
 'black_percent','white_percent','light_roi','light_x','light_y','light_width','light_height','light_status'];
function lightOptions(){
 const percent=id=>+($(id+'P').value || Math.min(40,Math.max(1,+$(id+'Custom').value||10)));
 return {high:percent('high'),low:percent('low'),threshold:+$('lightRange').value};
}
function analyzeLight(s,mode,settings){
 const {width,height}=s.frame,side=Math.min(width,height);
 const square=mode==='single';
 const roi=square ? s.roi || {x:Math.floor((width-side)/2),y:Math.floor((height-side)/2),w:side,h:side}
                  : {x:0,y:0,w:width,h:height};
 const x=Math.max(0,roi.x),y=Math.max(0,roi.y);
 const box={x,y,w:Math.max(0,Math.min(width,roi.x+roi.w)-x),h:Math.max(0,Math.min(height,roi.y+roi.h)-y)};
 const mask=s.hairMask?.mask;
 if(!square && !mask)box.w=0;
 const data=box.w && box.h ? s.frame.getContext('2d').getImageData(0,0,width,height).data : null;
 const result=measureLight(data,width,box,mask,settings);
 result.box=box;
 if(!square && !mask)result.warnings=['毛髪を自動抽出してください。'];
 Object.assign(result.values,{light_roi:square?(mask?'square & mask':'square'):'mask',
  light_x:x,light_y:y,light_width:box.w,light_height:box.h,light_status:result.warnings.join(' ')});
 return result;
}
function updateLight(s){
 s.light=s.frame && $('lightOn').checked ? analyzeLight(s,$('analysisMode').value,lightOptions()) : null;
}
function lightDisplay(key,value){
 return Number.isFinite(value)?value.toFixed(['hd_ratio','michelson_contrast'].includes(key)?3:2):'NA';
}
function lightCells(s){
 return lightKeys.map(k=>s.light?lightDisplay(k,s.light.values[k]):'—');
}
function overlayLight(s,target,layer){
 const ctx=target.getContext('2d'),r=s.light;
 ctx.drawImage(s.frame,0,0);
 if(layer==='original'||!r?.top)return;
 const {width,height}=target,im=ctx.getImageData(0,0,width,height),data=im.data;
 const seen=new Uint32Array(256),alpha=+$('lightAlpha').value/100;
 const box=r.box,mask=s.hairMask?.mask;
 const red=[255,32,32],blue=[30,105,255],yellow=[255,224,0],green=[0,220,165];
 for(let y=box.y;y<box.y+box.h;y++){
  for(let x=box.x;x<box.x+box.w;x++){
   const i=y*width+x;
   if(mask && !mask[i])continue;
   const v=luminance8(data,4*i);
   const {high,dark}=classifyLight(r,v,seen[v]++);
   let color;
   if(layer==='roi')color=green;
   if(layer==='fixed' && v>=r.values.highlight_threshold)color=yellow;
   if((layer==='high'||layer==='both') && high)color=red;
   if((layer==='dark'||layer==='both') && dark)color=blue;
   if(color)for(let j=0;j<3;j++)data[4*i+j]+=alpha*(color[j]-data[4*i+j]);
  }
 }
 ctx.putImageData(im,0,0);
}

function mountLight(s,p,i){
 const group=document.createElement('div');
 p.append(group);
 s.lightPanel=group;
 s.lightInfo=document.createElement('p');
 s.histogram=canvas(640,220);
 group.append(s.lightInfo,s.histogram);
 for(const [layer,label] of Object.entries({high:'ハイライト',dark:'暗部',both:'重畳',hist:'ヒストグラム'})){
  button(label+' PNG',()=>{
   const out=layer==='hist'?s.histogram:canvas(s.frame.width,s.frame.height);
   if(layer!=='hist')overlayLight(s,out,layer);
   saveCanvas(out,String.fromCharCode(65+i)+'_'+layer+'.png');
  },group);
 }
}
function renderHistograms(){
 const active=scenes.slice(0,count);
 const max=Math.max(1,...active.map(s=>s.light?.top?100*Math.max(...s.light.bins)/s.light.values.roi_valid_pixel_count:0));
 for(const s of active){
  if(!s.lightPanel)continue;
  const r=s.light;
  s.lightPanel.hidden=!r;
  if(!r)continue;
  const v=r.values,n=v.roi_valid_pixel_count;
  s.lightInfo.textContent=(n?'N='+n+' ｜ 0: '+v.black_percent.toFixed(2)+'% ｜ 255: '+v.white_percent.toFixed(2)+'% ｜ 青 ≤ '+v.dark_cutoff+' ／ 赤 ≥ '+v.highlight_cutoff+'（境界は一部抽出） ':'')+r.warnings.join(' ');
  s.histogram.style.display=n?'block':'none';
  for(const b of s.lightPanel.querySelectorAll('button'))b.disabled=!n;
  if(!n)continue;
  const c=s.histogram.getContext('2d');
  c.fillStyle='#0d1a2b';c.fillRect(0,0,640,220);
  c.font='15px sans-serif';c.fillStyle='#eee';
  c.fillText(s.name+'  画素割合 (%)',50,20,250);
  c.fillText('平均 '+v.mean_luminance.toFixed(2),322,20);
  c.fillStyle='#ffd535';c.fillText('固定閾値 '+v.highlight_threshold,465,20);
  for(let j=0;j<=2;j++){
   c.fillStyle='#ccc';c.fillText((max*j/2).toFixed(1),2,184-j*74);
   c.fillStyle='#314158';c.fillRect(50,180-j*74,512,1);
  }
  for(let k=0;k<256;k++){
   let y=180;
   const d=r.bottom.counts[k],h=r.top.counts[k];
   const bar=(num,color)=>{
    const size=num*14800/n/max;
    c.fillStyle=color;c.fillRect(50+2*k,y-size,2,size);y-=size;
   };
   bar(d,'#368bff');bar(Math.max(0,r.bins[k]-d-h),'#99a6ba');bar(Math.min(h,r.bins[k]-d),'#ff5454');
  }
  c.fillStyle='#eee';
  for(const k of [0,64,128,192,255])c.fillText(k,47+2*k,202);
  c.fillText('輝度',595,202);
  for(const [pos,color,dash] of [[v.mean_luminance,'white',[]],[v.highlight_threshold,'#ffd535',[5,3]]]){
   c.beginPath();c.strokeStyle=color;c.setLineDash(dash);c.moveTo(51+2*pos,32);c.lineTo(51+2*pos,180);c.stroke();
  }
 }
}

function drawComparison(){
 const metric=$('lightMetric'),key=metric.value;
 const c=$('lightChart').getContext('2d'),active=scenes.slice(0,count);
 const values=active.map(s=>key==='psd'||key==='dbc'?s.result?.[key].value:
  s.metrics?.[key]??s.light?.values[key]);
 const valid=values.filter(Number.isFinite);
 const min=Math.min(0,...valid),max=Math.max(0,...valid);
 const y=v=>280-225*(v-min)/(max-min||1);
 c.fillStyle='#0d1a2b';c.fillRect(0,0,960,350);
 c.fillStyle='white';c.textAlign='left';c.font='18px sans-serif';
 c.fillText(metric.selectedOptions[0].text,20,28);
 c.font='15px sans-serif';
 for(let i=0;i<=4;i++){
  c.fillStyle='#314158';c.fillRect(105,280-i*225/4,840,1);
  c.fillStyle='#ccc';c.fillText(Number((min+(max-min||1)*i/4).toPrecision(4)),8,284-i*225/4,94);
 }
 const step=840/count;
 c.textAlign='center';
 let last;
 active.forEach((s,i)=>{
  const x=105+(i+.5)*step,v=values[i];
  c.fillStyle='#eee';c.fillText(s.name,x,316,step-6);
  if(!Number.isFinite(v)){c.fillText('NA',x,156);last=null;return}
  c.fillStyle=colors[i];
  if($('lightStyle').value==='bar')c.fillRect(x-step*.27,y(v),step*.54,y(0)-y(v));
  else{
   if(last){c.strokeStyle='#88cfff';c.beginPath();c.moveTo(...last);c.lineTo(x,y(v));c.stroke()}
   last=[x,y(v)];c.beginPath();c.arc(x,y(v),5,0,2*Math.PI);c.fill();
  }
  c.fillStyle='white';
  c.fillText(lightKeys.includes(key)?lightDisplay(key,v):key.startsWith('hair')?v:fmt(v),x,y(v)-9,step-5);
 });
}
function setupLight(){
 for(const id of ['high','low']){
  const select=$(id+'P');
  for(const v of [5,10,15,20,25])select.add(new Option(v,v));
  select.add(new Option('任意',''));select.value='10';
 }
 const metric=$('lightMetric');
 for(const [key,label] of Object.entries({psd:'PSD β',dbc:'DBC D',...lightLabels,hair_area_px2:'ROI面積（px²）',hair_width_px:'ROI横幅（px）'})){
  metric.add(new Option(label,key));
 }
 metric.value='hd_ratio';
 metric.onchange=$('lightStyle').onchange=drawComparison;
 $('lightSave').onclick=()=>saveCanvas($('lightChart'),metric.value+'.png');
 for(const label of Object.values(lightLabels)){
  const th=document.createElement('th');th.textContent=label;$('resultHead').append(th);
 }
 $('analysisMode').addEventListener('change',()=>{
  scenes.forEach(resetAnalysis);
  render();renderResults();
 });
 $('lightSettings').oninput=e=>{
  const t=e.target;
  for(const id of ['high','low'])$(id+'Custom').hidden=!!$(id+'P').value;
  if(t.id==='lightRange')$('lightThreshold').value=t.value;
  if(t.id==='lightThreshold' && t.value && t.validity.valid)$('lightRange').value=t.value;
  if(t.id==='lightLayer')$('lightPreview').checked=true;
  if(['lightAlpha','lightLayer','lightPreview'].includes(t.id)){
   scenes.slice(0,count).forEach(s=>draw(s));return;
  }
  if(!t.validity.valid || (t.type==='number' && !t.value))return;
  scenes.forEach(updateLight);renderResults();
 };
 for(const el of $('lightSettings').querySelectorAll('input[type=number]')){
  el.onchange=()=>{
   if(!el.value||!el.validity.valid){
    el.value=el.defaultValue;el.dispatchEvent(new Event('input',{bubbles:true}));
   }
  };
 }
}
