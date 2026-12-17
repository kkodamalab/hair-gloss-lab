'use strict';
// ZIP STORE only. PNGs are already compressed. Read one entry at a time
// and keep the output in Blob parts rather than a second full-size buffer.
const localArchive=(()=>{
 const table=Uint32Array.from({length:256},(_,i)=>{
  for(let k=0;k<8;k++)i=(i>>>1)^((i&1)?0xedb88320:0);
  return i;
 });
 function crc(bytes){
  let c=-1;
  for(let i=0;i<bytes.length;i++)c=table[(c^bytes[i])&255]^(c>>>8);
  return (~c)>>>0;
 }
 const encoder=new TextEncoder();
 function writer(){
  const files=[],directory=[];
  let offset=0,entries=0;
  async function add(name,blob){
   const key=encoder.encode(name),size=blob.size;
   if(offset+size+key.length+30>=0xffffffff)throw Error('ZIPの上限4GBを超えます');
   const sum=crc(new Uint8Array(await blob.arrayBuffer()));
   const header=new DataView(new ArrayBuffer(30));
   header.setUint32(0,0x04034b50,true);
   header.setUint16(4,20,true);
   header.setUint16(6,2048,true);
   header.setUint16(12,33,true);
   header.setUint32(14,sum,true);
   header.setUint32(18,size,true);
   header.setUint32(22,size,true);
   header.setUint16(26,key.length,true);
   files.push(header,key,blob);
   const entry=new DataView(new ArrayBuffer(46));
   entry.setUint32(0,0x02014b50,true);
   entry.setUint16(4,20,true);
   new Uint8Array(entry.buffer,6,26).set(new Uint8Array(header.buffer,4));
   entry.setUint32(42,offset,true);
   directory.push(entry,key);
   entries++;
   offset+=30+size+key.length;
  }
  function finish(){
   const index=new Blob(directory),end=new DataView(new ArrayBuffer(22));
   end.setUint32(0,0x06054b50,true);
   end.setUint16(8,entries,true);
   end.setUint16(10,entries,true);
   end.setUint32(12,index.size,true);
   end.setUint32(16,offset,true);
   return new Blob([...files,index,end],{type:'application/zip'});
  }
  return {add,finish};
 }
 async function reader(file){
  const entries=new Map(),decoder=new TextDecoder();
  let pos=0;
  const fail=()=>{throw Error('このアプリで保存した未変更のプロジェクトZIPを選択してください')};
  while(pos+30<=file.size){
   const head=new DataView(await file.slice(pos,pos+30).arrayBuffer());
   if(head.getUint32(0,true)===0x02014b50)break;
   if(head.getUint32(0,true)!==0x04034b50||head.getUint16(8,true)!==0||entries.size>1000)fail();
   const length=head.getUint16(26,true),size=head.getUint32(18,true);
   pos+=30;
   const key=decoder.decode(await file.slice(pos,pos+length).arrayBuffer());
   pos+=length+head.getUint16(28,true);
   if(pos+size>file.size||entries.has(key))fail();
   entries.set(key,{pos,size,sum:head.getUint32(14,true)});
   pos+=size;
  }
  return async(key,type='image/png')=>{
   const e=entries.get(key);
   if(!e)fail();
   const blob=file.slice(e.pos,e.pos+e.size,type);
   if(crc(new Uint8Array(await blob.arrayBuffer()))!==e.sum)fail();
   return blob;
  };
 }
 return {writer,reader};
})();
