'use strict';
const timeline=(()=>{
 const version='0.9.1',surface=$('surface'),editor=$('editor'),viewport=$('viewport');
 const controls=['seriesMode','resolution','patchSize','patchOverlap','maskHeight','lightOn','highP','lowP','highCustom','lowCustom','lightRange','fixed'];
 const editControls=['editMethod','gridSize','gridVisible','tool','radius'];
 const gridMode=()=>$('editMethod').value==='grid';
 function showTools(){
  const grid=gridMode(),tool=$('tool');
  $('gridControls').hidden=!grid;
  $('brushControls').hidden=grid;
  const toggle=tool.querySelector('[value=toggle]');
  toggle.hidden=toggle.disabled=!grid;
  if(!grid&&tool.value==='toggle')tool.value='add';
  tool.querySelector('[value=add]').textContent=grid?'追加':'追加ブラシ';
  tool.querySelector('[value=erase]').textContent=grid?'削除':'削除ブラシ';
 }
 showTools();
 $('editMethod').onchange=()=>{
  $('tool').value=gridMode()?'toggle':'add';
  showTools();paint();
 };
 let frames=[],project=null,index=0,zoom=1,busy=false,drag=null;
 const active=()=>frames[index],mode=()=>$('seriesMode').value;
 const note=text=>$('seriesMessage').textContent=text;
 const wait=()=>new Promise(resolve=>setTimeout(resolve,0));
 const on=(id,fn)=>$(id).onclick=fn;
 const pad=n=>String(n).padStart(2,'0');
 const options=()=>({start:+$('videoStart').value,end:+$('videoEnd').value,points:+$('videoPoints').value,
  step:+$('videoStep').value,mode:$('videoSamplingMode').value});
 function settings(){
  return Object.fromEntries([...controls,...editControls].map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));
 }
 async function task(fn){
  if(busy||drag)return;
  busy=true;
  const main=document.querySelector('main');
  main.inert=true;
  note('');
  try{await fn()}
  catch(e){note('処理できませんでした。'+e.message)}
  finally{busy=false;main.inert=false}
 }
 function plan(){
  const o=options();
  $('videoStep').disabled=o.mode==='equal';
  $('videoPoints').disabled=o.mode!=='equal';
  try{
   const times=samplePlan(o);
   $('videoPlan').textContent='抽出予定 '+times.length+'枚 ｜ '+times.map(t=>t.toFixed(3)).join(' / ')+' 秒';
  }catch(e){$('videoPlan').textContent=e.message}
 }
 for(const id of ['videoStart','videoEnd','videoPoints','videoStep','videoSamplingMode'])$(id).oninput=plan;
 for(const letter of ['A','B'])on('markVideo'+letter,()=>{
  if(current?.type!=='video')return note('先に動画を選んでください');
  $(letter==='A'?'videoStart':'videoEnd').value=$('video').currentTime;
  plan();
 });
 plan();

 async function capture(video,t){
  let id,mediaTime=null;
  if(video.requestVideoFrameCallback){
   id=video.requestVideoFrameCallback((_,info)=>{mediaTime=info.mediaTime});
  }
  try{
   await videoSeek(video,t);
   const frame=canvas(video.videoWidth,video.videoHeight);
   frame.getContext('2d',{willReadFrequently:true}).drawImage(video,0,0);
   if(id!=null && mediaTime===null)await new Promise(resolve=>setTimeout(resolve,45));
   return {frame,mediaTime};
  }finally{if(id!=null)video.cancelVideoFrameCallback(id)}
 }
 function replaceOK(){
  return !frames.length||confirm('現在の全フレーム・編集履歴・結果を置き換えます。保存済みですか？');
 }
 function generate(f,threshold=null){
  f.heightFraction=maskHeightFraction();
  f.hairMask=hairMaskAuto(f.frame,f.heightFraction,threshold);
  f.auto=f.hairMask.mask.slice();
  f.reviewed=false;f.manual=!!f.boxEdited;if(!f.boxEdited)f.copied=null;
  markStale(f);
 }
 on('extract',()=>task(async()=>{
  const v=$('video'),o=options(),times=samplePlan(o);
  if(current?.type!=='video'||!Number.isFinite(v.duration)||o.end>v.duration)throw Error('動画の読み込みとA・Bの範囲を確認してください');
  const mib=Math.ceil(v.videoWidth*v.videoHeight*times.length*6/1048576);
  if(mib>768&&!confirm('画像とマスクだけで約'+mib+' MiBのメモリを使います。必要に応じ点数を減らしてください。続けますか？'))return;
  if(!replaceOK())return;
  const {name,size,lastModified}=current.file,original=v.currentTime,list=[],seen=new Set();
  v.pause();
  try{
   for(const [i,time] of times.entries()){
    note('フレーム抽出中 '+(i+1)+' / '+times.length);
    const {frame,mediaTime}=await capture(v,time);
    const {width:w,height:h}=frame,side=Math.min(w,h);
    const f={frame,time,mediaTime,elapsed:time-o.start,normalized:100*((time-o.start)/(o.end-o.start)),
     roi:{x:Math.floor((w-side)/2),y:Math.floor((h-side)/2),w:side,h:side},
     included:true,reason:'',undo:[],redo:[],result:null,stale:false};
    note('自動ROI生成中 '+(i+1)+' / '+times.length);
    await wait();
    generate(f);
    // Equal pixels can also occur during a still shot, so flag as a possibility.
    const data=frame.getContext('2d').getImageData(0,0,w,h).data;
    let hash=0;
    for(let j=0;j<data.length;j+=4)hash=Math.imul(hash^((data[j]<<16)|(data[j+1]<<8)|data[j+2]),16777619);
    f.duplicate=seen.has(hash)||(mediaTime!=null&&seen.has('t'+mediaTime));
    seen.add(hash);
    if(mediaTime!=null)seen.add('t'+mediaTime);
    list.push(f);
   }
  }finally{await videoSeek(v,original)}
  install(list,{name,size,lastModified,...o,width:v.videoWidth,height:v.videoHeight});
 }));
 function install(list,info){
  frames=list;project=info;index=0;zoom=1;editor.hidden=true;
  $('seriesSource').textContent=info.name+' ｜ '+info.width+' × '+info.height+' px ｜ A '+info.start+' s 〜 B '+info.end+' s';
  $('frames').replaceChildren();
  frames.forEach((f,i)=>{
   const b=document.createElement('button');
   const title=document.createElement('strong');
   title.textContent='Frame '+pad(i+1)+(i===0?'（A）':i===frames.length-1?'（B）':'');
   const time=document.createElement('span');
   time.textContent=f.time.toFixed(3)+' s ｜ '+f.normalized.toFixed(2)+'%';
   const scale=250/Math.max(f.frame.width,f.frame.height);
   f.thumb=canvas(Math.max(1,Math.round(scale*f.frame.width)),Math.max(1,Math.round(scale*f.frame.height)));
   f.label=document.createElement('span');
   b.append(title,time,f.thumb,f.label);
   b.onclick=()=>openFrame(i);
   $('frames').append(b);
   refresh(f);
  });
  progress();plot();
  note(frames.some(f=>f.duplicate)?'⚠ 同じフレームの可能性があります。静止区間でも検出されます。':'フレームを選んで確認、またはそのまま解析できます。');
 }
 function progress(){
  const included=frames.filter(f=>f.included),done=included.filter(f=>f.reviewed);
  $('reviewCount').textContent='全'+frames.length+'枚 ｜ 確認済み'+done.length+'枚（うち手動修正'+done.filter(f=>f.manual).length+'枚）｜ 未確認'+(included.length-done.length)+'枚 ｜ 除外'+(frames.length-included.length)+'枚';
 }
 function label(f){
  if(!f.included)return '－ 解析対象外';
  const status=!f.area?'⚠ 自動抽出エラー・要確認':f.manual?'✎ 手動修正済み':f.reviewed?'✓ 確認済み':'○ 未確認';
  return status+(f.manual||!f.area?(f.reviewed?' ✓ 確認済み':' ○ 未確認'):'')+
   (f.duplicate?' ⚠ 重複候補':'')+(f.stale?' ｜ 再解析が必要':f.result?' ｜ '+(f.result.status==='ok'?'解析済み':f.result.status):'');
 }
 function refresh(f){
  f.area=maskChanges(f.auto,f.hairMask.mask).final_mask_area_px;
  f.label.textContent=label(f);
  f.label.className=f.included&&(!f.area||f.stale||f.duplicate)?'warning':f.reviewed?'done':'';
  drawFrame(f,f.thumb,'overlay',.46);
 }
 function drawFrame(f,c,view,alpha){
  const ctx=c.getContext('2d'),w=c.width,h=c.height;
  ctx.drawImage(f.frame,0,0,w,h);
  if(view==='gray')mono(c);
  const mask=f.hairMask.mask,W=f.frame.width,H=f.frame.height;
  if(view==='mask'||view==='roi'||view==='overlay'){
   const image=ctx.getImageData(0,0,w,h),d=image.data;
   for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=(y*w+x)*4,on=mask[Math.floor(y*H/h)*W+Math.floor(x*W/w)];
    if(view==='mask')d[i]=d[i+1]=d[i+2]=on?255:0;
    else if(view==='roi'){if(!on)d[i]=d[i+1]=d[i+2]=0}
    else if(on){
     d[i]*=1-alpha;d[i+1]+=(230-d[i+1])*alpha;d[i+2]+=(176-d[i+2])*alpha;
    }
   }
   ctx.putImageData(image,0,0);
  }
  if(view==='overlay'||(c===surface && view!=='mask' && mode()==='single')){
   const {x,y,w:side}=f.roi;
   if(mode()==='single'||(c===surface && ['resize','move'].includes($('tool').value))){
    ctx.strokeStyle='#ffcc55';ctx.lineWidth=Math.max(2,w/500);
    ctx.strokeRect(x*w/W,y*h/H,side*w/W,side*h/H);
   }
  }
 }
 function paint(){
  if(editor.hidden)return;
  const f=active(),view=$('view').value;
  surface.style.width=zoom*100+'%';
  drawFrame(f,surface,view==='overlay'&&!$('visibleMask').checked?'color':view,+$('opacity').value/100);
  if(gridMode()&&$('gridVisible').checked){
   drawMaskGrid(surface.getContext('2d'),f.hairMask,+$('gridSize').value,true);
  }
  $('coords').textContent='x='+f.roi.x+' y='+f.roi.y+' ｜ '+f.roi.w+' px';
  $('side').value=f.roi.w;
 }
 function sync(){
  const f=active();if(!f)return;
  $('position').textContent='Frame '+pad(index+1)+' / '+frames.length+' ｜ '+f.time.toFixed(3)+' s ｜ '+f.normalized.toFixed(2)+'%';
  $('frameState').textContent=label(f)+' ｜ '+f.area+' px²';
  $('include').checked=f.included;$('reason').value=f.reason;$('reason').disabled=f.included;
  $('threshold').value=f.hairMask.threshold;
  $('side').max=Math.min(f.frame.width,f.frame.height);
  $('side').disabled=$('fixed').checked;
  $('undo').disabled=!f.undo.length;$('redo').disabled=!f.redo.length;
  $('prev').disabled=$('copyPrev').disabled=!index;
  $('next').disabled=$('copyNext').disabled=index===frames.length-1;
  paint();
 }
 function openFrame(i){
  if(drag||!frames[i])return;
  active().thumb.parentElement.classList.remove('selected');
  index=i;const f=active();
  f.thumb.parentElement.classList.add('selected');
  editor.hidden=false;
  surface.width=f.frame.width;surface.height=f.frame.height;
  sync();
  editor.scrollIntoView({block:'start'});
 }
 on('review',()=>frames.length?openFrame(index):note('先に抽出してください'));
 on('prev',()=>openFrame(index-1));on('next',()=>openFrame(index+1));
 on('backList',async()=>{
  if(document.fullscreenElement)await document.exitFullscreen();
  editor.hidden=true;active().thumb.scrollIntoView({block:'center'});
 });
 on('full',()=>document.fullscreenElement?document.exitFullscreen():editor.requestFullscreen());
 $('full').hidden=!document.fullscreenEnabled;
 document.addEventListener('keydown',e=>{
  if(editor.hidden||busy||drag||e.target.matches('input,select,textarea,[contenteditable]')||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();openFrame(index+(e.key==='ArrowLeft'?-1:1))}
 });
 function update(){
  refresh(active());progress();sync();plot();
 }
 function approve(){
  active().reviewed=true;update();
 }
 on('approve',approve);
 on('advance',()=>{approve();openFrame(index+1)});
 on('pending',()=>{
  for(let i=1;i<=frames.length;i++){
   const j=(index+i)%frames.length;
   if(frames[j].included&&!frames[j].reviewed)return openFrame(j);
  }
  $('frameState').textContent='対象フレームはすべて確認済みです';
 });
 $('include').onchange=()=>{active().included=$('include').checked;markStale(active());update()};
 $('reason').oninput=()=>{active().reason=$('reason').value};
 for(const id of ['view','opacity','visibleMask','tool','gridSize','gridVisible'])$(id).oninput=paint;
 for(const [id,factor] of [['in',1.4],['out',1/1.4],['fit',0]])on(id,()=>{
  zoom=factor?Math.max(.25,Math.min(8,zoom*factor)):1;paint();
 });
 $('fixed').onchange=sync;
 function manual(f){f.manual=true;f.reviewed=false;markStale(f)}
 function point(e){
  const r=surface.getBoundingClientRect();
  return {x:Math.max(0,Math.min(surface.width-1,Math.floor((e.clientX-r.left)*surface.width/r.width))),
   y:Math.max(0,Math.min(surface.height-1,Math.floor((e.clientY-r.top)*surface.height/r.height)))};
 }
 // Walk the segment in source pixels, including cells skipped between pointer events.
 function gridStroke(f,q){
  const {side,last,visited}=drag,dx=q.x-last.x,dy=q.y-last.y;
  const steps=Math.max(1,Math.abs(dx),Math.abs(dy));
  let changed=false;
  for(let i=1;i<=steps;i++){
   const x=last.x+dx*i/steps,y=last.y+dy*i/steps;
   const key=Math.floor(y/side)*f.frame.width+Math.floor(x/side);
   if(visited.has(key))continue;
   visited.add(key);
   const cell=maskGridCell(f.hairMask,x,y,side,true);
   // Decide toggle direction once. Fixed add/erase strokes are idempotent.
   drag.value??=cell.selected<cell.area/2?1:0;
   if(cell.selected===drag.value*cell.area)continue;
   if(!drag.edited){
    checkpoint(f);manual(f);plot();drag.edited=true;
   }
   fillMaskGridCell(f.hairMask,cell,drag.value);
   changed=true;
  }
  drag.last=q;
  if(changed)paint();
 }
 function stroke(e){
  if(!drag||e.pointerId!==drag.id)return;
  const {tool,start,box,last}=drag,f=active(),q=point(e);
  if(drag.visited)return gridStroke(f,q);
  if(tool==='pan'){
   viewport.scrollTo(drag.left+drag.x-e.clientX,drag.top+drag.y-e.clientY);
   return;
  }
  if(tool==='move')f.roi=fitBox(f,box.w,box.x+q.x-start.x,box.y+q.y-start.y);
  else if(tool==='resize'){
   const size=Math.max(5,Math.min(Math.abs(q.x-start.x),Math.abs(q.y-start.y)));
   f.roi=fitBox(f,size,start.x-(q.x<start.x?size:0),start.y-(q.y<start.y?size:0));
  }else{
   const radius=Math.max(2,Math.min(300,+$('radius').value)),dx=q.x-last.x,dy=q.y-last.y;
   const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/radius*2));
   for(let i=1;i<=steps;i++)maskBrush(f,last.x+i*dx/steps,last.y+i*dy/steps,tool==='add',radius);
  }
  drag.last=q;paint();
 }
 surface.onpointerdown=e=>{
  if(drag||e.button!==0)return;
  const f=active(),start=point(e);
  let tool=$('tool').value;
  if(tool==='resize'&&$('fixed').checked)tool='move';
  surface.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,tool,start,last:start,box:f.roi,x:e.clientX,y:e.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};
  if(gridMode()&&['toggle','add','erase'].includes(tool)){
   drag.side=+$('gridSize').value;
   drag.visited=new Set();
   drag.value=tool==='toggle'?null:Number(tool==='add');
  }else if(tool!=='pan'){checkpoint(f);
   if(tool==='move'||tool==='resize')f.boxEdited=true;
   manual(f);plot()}
  stroke(e);
 };
 surface.onpointermove=stroke;
 surface.onlostpointercapture=e=>{
  if(drag?.id===e.pointerId){drag=null;update()}
 };
 $('side').onchange=()=>{
  const f=active();
  if($('fixed').checked||!$('side').value||!$('side').validity.valid)return sync();
  checkpoint(f);f.boxEdited=true;f.roi=fitBox(f,+$('side').value);manual(f);update();
 };
 for(const key of ['undo','redo'])on(key,()=>{undoEdit(active(),key);update()});
 function overwrite(list){
  return !list.some(f=>f.manual)||confirm('手動修正済みの内容を上書きしますか？');
 }
 on('resetMask',()=>{
  const f=active();if(!overwrite([f]))return;
  checkpoint(f);f.hairMask.mask=f.auto.slice();f.manual=!!f.boxEdited;f.reviewed=false;if(!f.boxEdited)f.copied=null;markStale(f);update();
 });
 for(const [id,delta] of [['copyPrev',-1],['copyNext',1]])on(id,()=>{
  if(!overwrite([active()]))return;
  copyRegion(active(),frames[index+delta],index+delta+1);update();
 });
 for(const id of ['autoOne','autoAll','allSize','allBox'])on(id,()=>task(async()=>{
  const auto=id.startsWith('auto'),input=$('threshold'),threshold=+input.value;
  if(auto&&(!input.value||!input.validity.valid))throw Error('閾値は0〜255の整数です');
  const list=id==='autoOne'?[active()]:frames.filter(f=>auto||f!==active());
  if(!overwrite(list))return;
  for(const [i,f] of list.entries()){
   note('ROI更新中 '+(i+1)+' / '+list.length);await wait();
   checkpoint(f);
   if(auto)generate(f,threshold);
   else{
    f.roi=id==='allSize'?fitBox(f,active().roi.w):{...active().roi};
    manual(f);f.boxEdited=true;f.copied=index+1;
   }
   refresh(f);
  }
  note('ROI更新完了');update();
 }));
 function invalidateAll(){
  if(!frames.length)return;
  for(const f of frames){
   markStale(f);
   f.label.textContent=label(f);
   if(f.included&&f.stale)f.label.className='warning';
   drawFrame(f,f.thumb,'overlay',.46);
  }
  plot();paint();if(!editor.hidden)sync();
 }
 for(const id of controls.filter(k=>!['fixed','maskHeight'].includes(k)).concat('lightThreshold')){
  $(id).addEventListener('input',invalidateAll);
 }
 on('videoRun',()=>task(async()=>{
  if(!frames.length)throw Error('先にフレームを抽出してください');
  const count=frames.filter(f=>f.included&&!f.reviewed).length;
  if(count&&!confirm('未確認が'+count+'枚あります。現在のROIで解析しますか？'))return;
  const light=$('lightOn').checked?lightOptions():null;
  for(const [i,f] of frames.entries()){
   note('解析中 '+(i+1)+' / '+frames.length);
   await wait();
   f.result=f.included?analyzeFrame(f,mode(),light):null;
   f.stale=false;refresh(f);
  }
  note('解析完了。グラフの点を押すと対象フレームを確認できます。');
  plot();if(!editor.hidden)sync();
 }));
 const graph=$('temporalPlot');
 const metricLabels={beta:'PSD β',D:'DBC D',hair_area_px2:'毛髪面積（px²）',hair_area_ratio_pct:'毛髪面積率（%）',hair_width_px:'毛髪横幅（px）',hair_width_ratio_pct:'毛髪横幅率（%）',...lightLabels};
 const metricLabel=document.createElement('label');
 metricLabel.textContent='時系列グラフの指標 ';
 const metricSelect=document.createElement('select');
 metricSelect.id='seriesMetric';
 for(const [value,label] of [['both','PSD β / DBC D'],...Object.entries(metricLabels)]){
  const option=document.createElement('option');option.value=value;option.textContent=label;metricSelect.append(option);
 }
 metricLabel.append(metricSelect);graph.before(metricLabel);
 metricSelect.onchange=()=>plot();
 let hits=[];
 function plot(){
  const c=graph.getContext('2d'),key=$('axis').value;
  hits=[];
  c.fillStyle='#0d1a2b';c.fillRect(0,0,960,420);
  if(!frames.length)return;
  const ax=(f,i)=>key==='frame_index'?i+1:key==='elapsed_time_sec'?f.elapsed:f.normalized;
  const start=ax(frames[0],0),end=ax(frames.at(-1),frames.length-1);
  const summaries=[];
  c.font='16px sans-serif';c.textAlign='left';
  for(const [field,title,top,color] of (metricSelect.value==='both'?[['beta','PSD β',42,'#56b4e9'],['D','DBC D',215,'#e69f00']]:[[metricSelect.value,metricLabels[metricSelect.value],42,'#56b4e9']])){
   const vals=frames.map(f=>f.included?f.result?.[field]:null),valid=vals.filter(Number.isFinite);
   const stat=temporalSummary(vals.map(value=>({value})),'value');
   summaries.push(title+' 有効 '+stat.n+'枚　平均 '+fmt(stat.mean)+' SD '+fmt(stat.sd));
   const lo=Math.min(...valid),hi=Math.max(...valid),height=metricSelect.value==='both'?125:280;
   c.fillStyle=color;c.fillText(title,90,top-15);
   c.fillStyle='#40536b';c.fillRect(90,top,840,1);c.fillRect(90,top+height,840,1);
   if(!valid.length)continue;
   c.fillStyle='#eee';c.fillText(fmt(hi),8,top+6);c.fillText(fmt(lo),8,top+height+5);
   let previous=null;
   vals.forEach((v,i)=>{
    if(!Number.isFinite(v)){previous=null;return}
    const x=90+840*(ax(frames[i],i)-start)/(end-start),y=top+(hi===lo?height/2:height*(hi-v)/(hi-lo));
    if(previous){c.beginPath();c.moveTo(...previous);c.lineTo(x,y);c.strokeStyle=color;c.stroke()}
    c.fillStyle=color;c.beginPath();c.arc(x,y,4,0,Math.PI*2);c.fill();
    hits.push({x,y,i});previous=[x,y];
   });
  }
  c.fillStyle='white';c.textAlign='center';
  const ticks=Math.min(frames.length-1,8);
  for(let j=0;j<=ticks;j++){
   const i=Math.round((frames.length-1)*j/ticks),v=ax(frames[i],i);
   c.fillText(+v.toFixed(3),90+840*(v-start)/(end-start),370);
  }
  c.fillText($('axis').selectedOptions[0].text,510,403);
  $('videoSummary').textContent=summaries.join(' ｜ ')+' ｜ 再解析が必要 '+frames.filter(f=>f.stale&&f.included).length+'枚';
 }
 graph.onclick=e=>{
  const r=graph.getBoundingClientRect(),x=(e.clientX-r.left)*960/r.width,y=(e.clientY-r.top)*420/r.height;
  const distance=h=>Math.hypot(x-h.x,y-h.y);
  const nearest=hits.slice().sort((a,b)=>distance(a)-distance(b))[0];
  if(nearest&&distance(nearest)<18)openFrame(nearest.i);
 };
 $('axis').onchange=plot;
 on('plotPNG',()=>saveCanvas(graph,'time-series.png'));
 function row(f,i){
  const r=f.included?f.result:null;
  const box=mode()==='single'?f.roi:findMaskBounds(f.hairMask);
  return {
   frame_index:i+1,time:f.time,elapsed_time_sec:f.elapsed,normalized_time_pct:f.normalized,actual_frame_time_sec:f.mediaTime,
   point:i===0?'A':i===frames.length-1?'B':'P'+i,samplingMode:project.mode,file:project.name,
   roi_mode:mode(),roi_x:box?.x,roi_y:box?.y,roi_width:box?.w,roi_height:box?.h,
   ...maskChanges(f.auto,f.hairMask.mask),threshold:f.hairMask.threshold,mask_height_percent:f.heightFraction*100,
   reviewed:f.reviewed,manually_edited:f.manual,copied_from_frame:f.copied,
   included_in_analysis:f.included,exclusion_reason:f.reason,
   status:!f.included?'excluded':r?.status??(f.stale?'stale':'pending'),app_version:version,
   resolution:$('resolution').value,patch_size:$('patchSize').value,patch_overlap_pct:$('patchOverlap').value,
   patchCount:r?.patchCount,beta:r?.beta,betaSD:r?.betaSD,D:r?.D,DSD:r?.DSD,psd_r2:r?.psd_r2,dbc_r2:r?.dbc_r2,
   maskArea:r?.maskArea,...Object.fromEntries([...hairColumns,...lightColumns].map(k=>[k,r?.[k]]))
  };
 }
 on('videoCSV',()=>{
  if(!frames.length)return note('先に抽出してください');
  const rows=frames.map(row);
  const safe=v=>typeof v==='string'&&/^\s*[=+@-]/.test(v)?"'"+v:Number.isNaN(v)?null:v;
  save('video-time-series.csv','\ufeff'+csv([Object.keys(rows[0]),...rows.map(r=>Object.values(r).map(safe))]),'text/csv;charset=utf-8');
 });

 function renderPNG(f,kind){
  if(kind==='original')return f.frame;
  if(kind==='roi'&&mode()==='single')return modeCanvas(f.frame,f.roi,+$('resolution').value).c;
  const out=canvas(f.frame.width,f.frame.height);
  drawFrame(f,out,kind,.45);
  return out;
 }
 const filename=(i,kind)=>project.name.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]/gu,'_')+'_frame_'+String(i+1).padStart(3,'0')+'_'+kind+'.png';
 const png=c=>new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('PNG変換失敗')),'image/png'));
 for(const b of editor.querySelectorAll('[data-png]'))b.onclick=()=>saveCanvas(renderPNG(active(),b.dataset.png),filename(index,b.dataset.png));
 on('allPNG',()=>task(async()=>{
  if(!frames.length)throw Error('先に抽出してください');
  const zip=localArchive.writer();
  for(const [i,f] of frames.entries()){
   note('画像保存中 '+(i+1)+' / '+frames.length);
   for(const kind of ['original','overlay','mask','roi'])await zip.add(filename(i,kind),await png(renderPNG(f,kind)));
  }
  save('frames.zip',zip.finish(),'application/zip');note('画像ZIPを作成しました');
 }));
 // Store lossless source frames and packed mask history. Never serialize DOM nodes.
 on('projectSave',()=>task(async()=>{
  if(!frames.length)throw Error('先に抽出してください');
  const zip=localArchive.writer(),manifest={version,project,settings:settings(),index,frames:[]};
  for(const [i,f] of frames.entries()){
   note('プロジェクト保存中 '+(i+1)+' / '+frames.length);
   const {time,mediaTime,elapsed,normalized,included,reason,stale,result,duplicate}=f;
   const parts=[];
   const store=({mask,auto,...state})=>{parts.push(mask,auto);return state};
   const state=store(snapshot(f)),undo=f.undo.map(store),redo=f.redo.map(store);
   manifest.frames.push({time,mediaTime,elapsed,normalized,included,reason,stale,result,duplicate,state,undo,redo});
   await zip.add(i+'.png',await png(f.frame));
   await zip.add(i+'.bin',new Blob(parts));
  }
  await zip.add('project.json',new Blob([JSON.stringify(manifest)]));
  save('hair-gloss-project.zip',zip.finish(),'application/zip');note('作業プロジェクトを保存しました');
 }));
 on('projectOpen',()=>$('projectFile').click());
 $('projectFile').onchange=()=>task(async()=>{
  const file=$('projectFile').files[0];$('projectFile').value='';
  if(!file||!replaceOK())return;
  const read=await localArchive.reader(file);
  const data=JSON.parse(await (await read('project.json')).text());
  const {width:w,height:h}=data.project,bytes=Math.ceil(w*h/8),list=[];
  const invalid=()=>{throw Error('プロジェクトの形式・サイズ・バージョンを確認してください')};
  if(![version,'0.9'].includes(data.version)||!Array.isArray(data.frames)||data.frames.length<2||data.frames.length>120||
     !(w>0&&h>0&&Number.isSafeInteger(w*h)))invalid();
  for(const [i,item] of data.frames.entries()){
   note('読込中 '+(i+1)+' / '+data.frames.length);
   const src=await createImageBitmap(await read(i+'.png'));
   if(src.width!==w||src.height!==h){src.close();invalid()}
   const frame=canvas(w,h);
   frame.getContext('2d',{willReadFrequently:true}).drawImage(src,0,0);src.close();
   const bits=new Uint8Array(await (await read(i+'.bin')).arrayBuffer());
   let offset=0;
   const take=()=>{offset+=bytes;return bits.subarray(offset-bytes,offset)};
   function load(s){
    const {x,y,w:side,h:height}=s.roi;
    if(![x,y,side].every(Number.isInteger)||x<0||y<0||side<1||height!==side||x+side>w||y+side>h)invalid();
    return {roi:s.roi,reviewed:s.reviewed,copied:s.copied,manual:s.manual,boxEdited:!!s.boxEdited,heightFraction:s.heightFraction,
     threshold:s.threshold,mask:take(),auto:take()};
   }
   const state=load(item.state);
   const f={...item,frame,undo:item.undo.map(load),redo:item.redo.map(load)};
   if(offset!==bits.length)invalid();
   restoreSnapshot(f,state);
   if(f.stale||!f.included)f.result=null;
   list.push(f);
  }
  for(const id of [...controls,...editControls]){
   if(!(id in data.settings))continue;
   const el=$(id);
   if(el.tagName==='SELECT'&&![...el.options].some(o=>o.value===data.settings[id]))continue;
   el[el.type==='checkbox'?'checked':'value']=data.settings[id];
  }
  showTools();
  for(const id of ['high','low'])$(id+'Custom').hidden=!!$(id+'P').value;
  $('lightThreshold').value=$('lightRange').value;
  $('maskHeightValue').textContent=$('maskHeight').value+'%';
  for(const key of ['start','end','step','points'])$('video'+key[0].toUpperCase()+key.slice(1)).value=data.project[key];
  $('videoSamplingMode').value=data.project.mode;plan();
  scenes.forEach(resetAnalysis);render();renderResults();
  install(list,data.project);index=frames[data.index]?data.index:0;
  note('作業を復元しました。元動画なしで編集・再解析できます。');
 });
 return {get frames(){return frames},get index(){return index}};
})();
