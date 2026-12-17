const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const c=vm.createContext({});
for(const file of ['analysis-modes.js','series-core.js'])vm.runInContext(fs.readFileSync(file,'utf8'),c);
const plan=(points,mode='equal')=>Array.from(c.samplePlan({start:1,end:5,mode,step:1.5,points}));
for(const n of [2,3,7,20,120]){
 const times=plan(n);
 assert.equal(times.length,n);
 for(let i=0;i<n;i++)assert.equal(times[i],1+4*i/(n-1));
}
assert.throws(()=>plan(121));
assert.deepEqual(plan(20,'interval'),[1,2.5,4,5]);
const a=Uint8Array.from([0,0,1,1,0,1,1,1,0]),b=a.slice();
b[0]=1;b[3]=0;
assert.deepEqual({...c.maskChanges(a,b)},{auto_mask_area_px:5,final_mask_area_px:5,mask_added_px:1,mask_removed_px:1});
assert.deepEqual([...c.unpackMask(c.packMask(a),9)],[...a]);
const fixture=()=>({frame:{width:3,height:3},hairMask:{mask:a.slice()},auto:a.slice(),roi:{x:0,y:0,w:2,h:2},undo:[],redo:[],result:{beta:2}});
const f=fixture(),source=fixture();
source.hairMask.mask=b;
c.copyRegion(f,source,2);
assert.equal(f.reviewed,false);
assert.equal(f.result,null);
source.hairMask.mask[0]=0;
assert.equal(f.hairMask.mask[0],1);
c.undoEdit(f,'undo');assert.deepEqual([...f.hairMask.mask],[...a]);
c.undoEdit(f,'redo');assert.equal(f.hairMask.mask[0],1);
console.log('PASS sampling, edits, packed history, independent copies and invalidation');
