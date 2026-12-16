const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const elements={patchSize:{value:'64'},patchOverlap:{value:'50'}};
const $=id=>elements[id];
function canvas(w,h){return {width:w,height:h,getContext(){return {drawImage(){},getImageData(){return {data:new Uint8ClampedArray(w*h*4)}}}}}}
function mono(c){return c.getContext('2d').getImageData()}
const context=vm.createContext({console,Float64Array,Uint8Array,Uint32Array,Math,Number,Array,Error,canvas,mono,$});
vm.runInContext(fs.readFileSync('analysis.js','utf8'),context);
vm.runInContext(fs.readFileSync('analysis-modes.js','utf8'),context);
const run=(s)=>vm.runInContext(s,context);
assert.equal(run('interiorPatches({w:128,h:128,mask:new Uint8Array(128*128).fill(1)},64,32).length'),9);
assert.equal(run('interiorPatches({w:128,h:128,mask:new Uint8Array(128*128).fill(1)},128,64).length'),1);
const frame=canvas(256,256),scene={frame,hairMask:{w:256,h:256,mask:new Uint8Array(256*256).fill(1)}};
context.scene=scene;
let r=run('runPatchMode(scene,256)');
assert.equal(r.patchSize,64);assert.equal(r.analysisN,64);assert.equal(r.patchCount,49);
assert.equal(r.patches[0].roi.w,64);
assert.equal(r.patches[0].psd.fitRange[0],Math.log10(4/64));
assert.ok(Number.isFinite(r.dbc.value));
elements.patchSize.value='128';
r=run('runPatchMode(scene,256)');
assert.equal(r.analysisN,128);assert.equal(r.patchCount,9);
assert.equal(r.patches[0].psd.fitRange[0],Math.log10(4/128));
const spatial=run('patchSpatialRows({patches:[{roi:{x:0,y:0,w:64,h:64},psd:{value:2},dbc:{value:2.4}}]},{w:256,h:256})');
assert.equal(spatial[0].cx,.125);assert.equal(spatial[0].cy,.125);
context.temporalRows=[{beta:1,D:2},{beta:3,D:4}];
const temporal=run("temporalSummary(temporalRows,'beta')");
assert.equal(temporal.mean,2);assert.equal(temporal.sd,1);
console.log('PASS: native 64/128, patch count, fit frequency, spatial centers, temporal aggregation');

// Full-frame metrics are independent of the ROI and patch grid.
{
 const frame={width:320,height:256};
 const mask=new Uint8Array(frame.width*frame.height);
 const measure=()=>context.hairMetrics({frame,hairMask:{w:320,h:256,mask}});
 assert.deepEqual({...measure()},{
  hair_area_px2:null,hair_area_ratio_pct:null,hair_width_px:null,hair_width_ratio_pct:null,
  image_width_px:320,image_height_px:256
 });
 for(let y=0;y<200;y++)mask.fill(1,y*320+96,y*320+196);
 assert.deepEqual({...measure()},{
  hair_area_px2:20000,hair_area_ratio_pct:24.4140625,hair_width_px:100,hair_width_ratio_pct:31.25,
  image_width_px:320,image_height_px:256
 });
 mask[0]=1;
 assert.equal(measure().hair_width_px,196);
 assert.equal(measure().hair_area_px2,20001);
 mask.fill(0,1);
 assert.equal(measure().hair_width_px,1);
 console.log('PASS: empty, rectangle, disconnected and single-pixel masks');
}
