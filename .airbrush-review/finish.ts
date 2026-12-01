import fs from "node:fs/promises";
import sharp from "sharp";
import assert from "node:assert/strict";
import {inspectVisualImageFile} from "../src/lib/visualFileStatus";

const manifest=JSON.parse(await fs.readFile(".airbrush-review/manifest.json","utf8"));
const plans=JSON.parse(await fs.readFile(".airbrush-review/finishing.json","utf8"));
const changed:string[]=[];
const pictures=[];
const clamp=(x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
function color(data:Buffer,cool:number,warm:number,sat:number) {
  if(cool===0&&warm===0&&sat===1)return;
  for(let i=0;i<data.length;i+=3){
    const r=data[i]/255,g=data[i+1]/255,b=data[i+2]/255, hi=Math.max(r,g,b),lo=Math.min(r,g,b),delta=hi-lo;
    if(delta<.002||hi===0)continue;
    let hue=hi===r?(g-b)/delta:hi===g?2+(b-r)/delta:4+(r-g)/delta;
    hue=(hue*60+360)%360;
    const weight=(1+Math.cos((hue-230)*Math.PI/180))/2;
    hue=(hue+cool*weight+warm*(1-weight)+360)%360;
    const c=clamp(delta/hi*sat,0,1)*hi, h=hue/60, x=c*(1-Math.abs(h%2-1)),m=hi-c;
    const rgb=h<1?[c,x,0]:h<2?[x,c,0]:h<3?[0,c,x]:h<4?[0,x,c]:h<5?[x,0,c]:[c,0,x];
    for(let k=0;k<3;k++)data[i+k]=Math.round((rgb[k]+m)*255);
  }
}
for(const entry of manifest){
  const {date,kind}=entry,stem=date+"-"+kind;
  const image="public/generated/visuals/"+stem+".webp",meta="data/visuals/"+stem+".json";
  const [cx,cy,scale,rotation,cool,warm,sat]=plans[date.slice(-2)+"-"+kind];
  if(scale!==1||rotation||cool||warm||sat!==1){
    let width=Math.round(768*scale),height=Math.round(960*scale);
    if(rotation===90||rotation===270){height=Math.round(width*.8)}
    const left=clamp(Math.round(cx*768-width/2),0,768-width),top=clamp(Math.round(cy*960-height/2),0,960-height);
    const crop={left,top,width,height};
    const clip=await sharp(image).extract(crop).png().toBuffer();
    const pixels=await sharp(clip).rotate(rotation).resize(768,960).removeAlpha().raw().toBuffer();
    color(pixels,cool,warm,sat);
    const result=await sharp(pixels,{raw:{width:768,height:960,channels:3}}).webp({quality:87,effort:6}).toBuffer();
    await fs.writeFile(image,result);
    const v=JSON.parse(await fs.readFile(meta,"utf8"));v.finishing={crop,rotation,cool_hue_shift:cool,warm_hue_shift:warm,saturation:sat};
    await fs.writeFile(meta,JSON.stringify(v,null,2)+"\n");changed.push(image,meta);
  }
  assert.equal((await inspectVisualImageFile(image)).usable,true,stem);
  pictures.push({label:stem,image});
}
const ref="data/settings/airbrush-reference.webp";
await sharp("public/generated/visuals/2026-11-30-dream.webp").extract({left:32,top:365,width:224,height:280}).modulate({saturation:.55}).webp({quality:88,effort:6}).toFile(ref);
changed.push(ref);
for(const [date,kind] of [["2026-11-28","poem"],["2026-11-30","dream"]]){
 const stem=date+"-"+kind;const f="public/generated/visuals/"+stem+".webp";
 assert.equal((await inspectVisualImageFile(f)).usable,true,stem);
 pictures.push({label:stem,image:f});
}
pictures.sort((a,b)=>a.label.localeCompare(b.label));
const overlays=[];
for(const [i,p] of pictures.entries()){
 const left=i%6*150,top=Math.floor(i/6)*209;
 overlays.push({input:await sharp(p.image).resize(150,187).png().toBuffer(),left,top});
 overlays.push({input:Buffer.from('<svg width="150" height="22"><text x="6" y="15" font-family="sans-serif" font-size="12" fill="white">'+p.label.slice(5)+'</text></svg>'),left,top:top+187});
}
const sheet=".airbrush-review/final.webp";
await sharp({create:{width:900,height:836,channels:3,background:"#292929"}}).composite(overlays).webp({quality:78}).toFile(sheet);
changed.push(sheet);
await fs.writeFile(".airbrush-review/ready-paths.txt",changed.join("\n")+"\n");
console.log("Validated all",pictures.length,"finished archive images.");
