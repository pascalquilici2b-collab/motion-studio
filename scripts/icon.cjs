'use strict';
// Format the existing logo for Windows; no artwork is redrawn.
// Run with the Electron executable: electron scripts/icon.cjs
const {app,nativeImage}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..'),sizes=[16,20,24,32,40,48,64,128,256];
try{
 const source=nativeImage.createFromPath(path.join(root,'ui/logo.png'));
 if(source.isEmpty())throw Error('Logo introuvable');
 const {width,height}=source.getSize(),pixels=source.toBitmap();
 let left=width,top=height,right=-1,bottom=-1;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++)if(pixels[(y*width+x)*4+3]>127){left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
 if(right<left)throw Error('Logo transparent');
 const logo=source.crop({x:left,y:top,width:right-left+1,height:bottom-top+1}),bounds=logo.getSize();
 const images=sizes.map(size=>{
  const scale=(size-2)/Math.max(bounds.width,bounds.height),w=Math.max(1,Math.round(bounds.width*scale)),h=Math.max(1,Math.round(bounds.height*scale));
  const resized=logo.resize({width:w,height:h,quality:'best'}).toBitmap(),square=Buffer.alloc(size*size*4);
  const x=Math.floor((size-w)/2),y=Math.floor((size-h)/2);
  for(let row=0;row<h;row++)resized.copy(square,((y+row)*size+x)*4,row*w*4,(row+1)*w*4);
  return nativeImage.createFromBitmap(square,{width:size,height:size,scaleFactor:1}).toPNG();
 });
 const header=Buffer.alloc(6+16*sizes.length);header.writeUInt16LE(1,2);header.writeUInt16LE(sizes.length,4);
 let offset=header.length;
 images.forEach((png,i)=>{const entry=6+i*16,size=sizes[i];header[entry]=header[entry+1]=size===256?0:size;header.writeUInt16LE(1,entry+4);header.writeUInt16LE(32,entry+6);header.writeUInt32LE(png.length,entry+8);header.writeUInt32LE(offset,entry+12);offset+=png.length;});
 fs.writeFileSync(path.join(root,'assets/icon.ico'),Buffer.concat([header,...images]));
 fs.writeFileSync(path.join(root,'assets/icon.png'),images.at(-1));
 console.log(JSON.stringify({source:'ui/logo.png',sizes}));app.exit(0);
}catch(error){console.error(error.message);app.exit(1);}
