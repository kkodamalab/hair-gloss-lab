const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const api=vm.createContext({});
vm.runInContext(fs.readFileSync('luminance.js','utf8'),api);
function measure(gray,mask,settings={}){
 const pixels=Uint8ClampedArray.from(gray.flatMap(v=>[v,v,v,255]));
 return api.measureLight(pixels,10,{x:0,y:0,w:10,h:gray.length/10},mask,
  {high:10,low:10,threshold:180,...settings});
}
const fill=(n,v)=>Array(n).fill(v);
function check(gray,expected){
 const r=measure(gray);
 const {mean_luminance,sd_luminance,highlight_mean,dark_mean,hd_ratio,hd_difference,
  michelson_contrast,highlight_area_percent}=r.values;
 const actual=[mean_luminance,sd_luminance,highlight_mean,dark_mean,hd_ratio,hd_difference,
  michelson_contrast,highlight_area_percent];
 assert.deepEqual(actual,expected);
 console.log('PASS',JSON.stringify(actual));
 return r;
}
const uniform=check(fill(100,100),[100,0,100,100,1,0,0,0]);
check([...fill(50,50),...fill(50,200)],[125,75,200,50,4,150,.6,50]);
check([...fill(10,30),...fill(80,100),...fill(10,210)],[104,Math.sqrt(1684),210,30,7,180,.75,10]);
check(fill(100,0),[0,0,0,0,null,0,null,0]);
const mask=Array.from({length:100},(_,i)=>+(i%7===0||i%9===1));
const region=bg=>({...measure(mask.map((v,i)=>v?i:bg),mask).values});
for(const bg of [128,255])assert.deepEqual(region(bg),region(0));
assert.equal(region(0).dark_cutoff>0,true);
assert.ok(region(0).black_percent>0);
assert.equal(measure(fill(100,100),fill(100,0)).values.roi_valid_pixel_count,0);
assert.equal(measure(fill(100,100),[1]).values.hd_ratio,1);
const custom=measure(fill(100,180),null,{high:5.5,low:25,threshold:180}).values;
assert.equal(custom.highlight_pixel_count,6);
assert.equal(custom.dark_pixel_count,25);
assert.equal(custom.highlight_area_percent,100);
for(let i=0;i<100;i++){
 const {high,dark}=api.classifyLight(uniform,100,i);
 assert.equal(high,i>=90);assert.equal(dark,i<10);
}
assert.equal(api.luminance8([255,0,0],0),54);
console.log('PASS: irregular mask, clipping, empty/single ROI, ties, custom settings, RGB');
