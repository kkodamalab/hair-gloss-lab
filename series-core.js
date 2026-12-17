'use strict';
// Input times refer to the video timeline, never to a filtered list of frames.
function samplePlan({start,end,mode,points,step}){
 if(!Number.isFinite(end)||!Number.isFinite(start)||start<0||end<=start)throw Error('A・Bの時刻を確認してください');
 if(mode==='equal'){
  if(!Number.isInteger(points)||points<2||points>120)throw Error('点数は2〜120の整数です');
  return Array.from({length:points},(_,i)=>i===points-1?end:start+(end-start)*i/(points-1));
 }
 const times=videoSampleTimes(start,end,mode,step);
 if(Math.abs(times.at(-1)-end)<1e-9)times[times.length-1]=end;
 else times.push(end);
 if(times.length>120)throw Error('Bを含めて最大120枚です');
 return times;
}

function maskChanges(auto,mask){
 let area=0,added=0,removed=0;
 for(let i=0;i<mask.length;i++){
  area+=auto[i];
  if(mask[i]!==auto[i]){
   if(mask[i])added++;else removed++;
  }
 }
 return {auto_mask_area_px:area,final_mask_area_px:area+added-removed,mask_added_px:added,mask_removed_px:removed};
}

// One bit per pixel for history. Each snapshot owns its data.
function packMask(mask){
 const bytes=new Uint8Array(Math.ceil(mask.length/8));
 for(let i=0;i<mask.length;i++)bytes[i>>3]|=mask[i]<<(i&7);
 return bytes;
}
function unpackMask(bytes,n){
 const mask=new Uint8Array(n);
 for(let i=0;i<n;i++)mask[i]=(bytes[i>>3]>>(i&7))&1;
 return mask;
}
function snapshot(f){
 const {threshold,mask}=f.hairMask;
 return {threshold,mask:packMask(mask),auto:packMask(f.auto),roi:{...f.roi},heightFraction:f.heightFraction,
  copied:f.copied,manual:f.manual,boxEdited:!!f.boxEdited,reviewed:f.reviewed};
}
function restoreSnapshot(f,state){
 const {mask,auto,threshold,...rest}=state,n=f.frame.width*f.frame.height;
 Object.assign(f,rest,{roi:{...rest.roi},auto:unpackMask(auto,n)});
 f.hairMask={w:f.frame.width,h:f.frame.height,mask:unpackMask(mask,n),threshold};
}
function markStale(f){
 if(f.result)f.stale=true;
 f.result=null;
}
function checkpoint(f){
 f.undo.push(snapshot(f));
 if(f.undo.length>30)f.undo.shift();
 f.redo=[];
}
function undoEdit(f,key){
 if(!f[key].length)return;
 f[key==='undo'?'redo':'undo'].push(snapshot(f));
 restoreSnapshot(f,f[key].pop());
 markStale(f);
}
function fitBox(f,size,x=f.roi.x,y=f.roi.y){
 const w=Math.min(size,f.frame.width,f.frame.height);
 return {w,h:w,x:Math.min(f.frame.width-w,Math.max(0,x)),y:Math.min(f.frame.height-w,Math.max(0,y))};
}
function copyRegion(f,source,index){
 checkpoint(f);
 f.hairMask.mask=source.hairMask.mask.slice();
 f.roi={...source.roi};
 f.copied=index;f.boxEdited=true;
 f.reviewed=false;
 f.manual=true;
 markStale(f);
}
function analyzeFrame(f,mode,light){
 // Never regenerate a mask here. Keep shape and light measurements if a patch cannot fit.
 const metrics=hairMetrics(f);
 const result={...metrics,maskArea:metrics.hair_area_px2};
 if(light)Object.assign(result,analyzeLight(f,mode,light).values);
 try{
  if(mode!=='single' && !metrics.hair_area_px2)throw Error('空のマスク');
  const n=+$('resolution').value;
  const r=mode==='single'?runSingleMode(f,n):mode==='patch'?runPatchMode(f,n):runMaskMode(f,n);
  Object.assign(result,{patchCount:r.patchCount??null,beta:r.psd.value,betaSD:r.psdSD??null,D:r.dbc.value,DSD:r.dbcSD??null,
   psd_r2:r.psd.fit.r2,dbc_r2:r.dbc.fit.r2,status:'ok'});
  if(!Number.isFinite(result.beta)||!Number.isFinite(result.D))result.status='一部の指標が未定義';
 }catch(e){result.status=e.message}
 return result;
}
