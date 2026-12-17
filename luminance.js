'use strict';
function luminance8(data,i){
 return Math.round(.2126*data[i]+.7152*data[i+1]+.0722*data[i+2]);
}

// Counting sort of 8-bit values. Break ties in row-major order, taking
// dark pixels from the start and highlights from the end of the same order.
function measureLight(pixels,width,box,mask,{high,low,threshold}){
 if(![high,low].every(p=>Number.isFinite(p)&&p>=1&&p<=40) ||
    !Number.isInteger(threshold)||threshold<0||threshold>255){
  throw RangeError('抽出割合は1〜40%、閾値は0〜255の整数を指定してください');
 }
 const bins=new Uint32Array(256);
 let n=0,sum=0,bright=0;
 for(let y=box.y;y<box.y+box.h;y++){
  for(let x=box.x;x<box.x+box.w;x++){
   const i=y*width+x;
   if(mask && !mask[i])continue;
   const v=luminance8(pixels,i*4);
   bins[v]++;
   n++;
   sum+=v;
   if(v>=threshold)bright++;
  }
 }
 const values={highlight_percentile:high,dark_percentile:low,highlight_threshold:threshold,roi_valid_pixel_count:n};
 const warnings=[];
 if(!n)return {bins,values,warnings:['有効画素なし。ROIを確認してください。']};
 function tail(p,step){
  const k=Math.max(1,Math.ceil(n*p/100));
  let left=k,total=0;
  const counts=new Uint32Array(256);
  for(let v=step>0?0:255;left;v+=step){
   const take=Math.min(left,bins[v]);
   counts[v]=take;
   total+=take*v;
   left-=take;
   if(!left)return {mean:total/k,k,cutoff:v,counts};
  }
 }
 const top=tail(high,-1),bottom=tail(low,1);
 const h=top.mean,d=bottom.mean,mean=sum/n;
 let variance=0;
 for(let i=0;i<256;i++)variance+=bins[i]*(i-mean)**2;
 Object.assign(values,{
  mean_luminance:mean,sd_luminance:Math.sqrt(variance/n),
  highlight_mean:h,dark_mean:d,hd_ratio:d?h/d:null,hd_difference:h-d,
  michelson_contrast:h+d?(h-d)/(h+d):null,highlight_area_percent:100*bright/n,
  highlight_pixel_count:top.k,dark_pixel_count:bottom.k,
  highlight_cutoff:top.cutoff,dark_cutoff:bottom.cutoff,
  black_percent:100*bins[0]/n,white_percent:100*bins[255]/n
 });
 if(n<top.k+bottom.k)warnings.push('画素不足のため上下の抽出領域が重なります。');
 if(!variance)warnings.push('均一輝度です。');
 if(!d)warnings.push('暗部平均が0のためHD RatioはNA。');
 if(!h && !d)warnings.push('両平均の和が0のためMichelson ContrastはNA。');
 if(bins[0] || bins[255])warnings.push('黒つぶれ・白飛びの可能性があります。');
 return {bins,values,warnings,top,bottom};
}

function classifyLight(result,v,rank){
 const dark=rank<result.bottom.counts[v];
 const high=rank>=result.bins[v]-result.top.counts[v];
 return {dark,high};
}
