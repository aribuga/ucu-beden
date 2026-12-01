import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { spawnSync } from "node:child_process";
import sharp from "sharp";
import { createDreamVisual, createPoemVisual } from "../src/lib/visualEngine";
import { generateVisualImage } from "../src/lib/openaiImageProvider";
import { findExistingVisualImage, inspectVisualImageFile } from "../src/lib/visualFileStatus";

const mode=process.argv[2];
assert.ok(mode==="pilot"||mode==="remaining");
const manifest=JSON.parse(await fs.readFile(".airbrush-review/manifest.json","utf8"));
const approved="public/generated/visuals/2026-11-30-dream.webp";
console.log("Approved artwork inspection",JSON.stringify(await inspectVisualImageFile(approved)));
assert.equal(manifest.length,22);
assert.equal(new Set(manifest.map((x:any)=>x.date+x.kind)).size,22);
const pilot=(x:any)=>x.date==="2026-11-30"&&x.kind==="poem";
const selected=manifest.filter((x:any)=>mode==="pilot"?pilot(x):!pilot(x));
assert.equal(selected.length,mode==="pilot"?1:21);
for (const x of selected) {
  const args=["--import","tsx","src/scripts/backfillVisuals.ts","--reviewed","--dry-run","--kind="+x.kind,"--from="+x.date,"--to="+x.date];
  const pre=spawnSync(process.execPath,args,{encoding:"utf8"});
  assert.equal(pre.status,0,pre.stderr);
  assert.ok(pre.stdout.includes('"status":"would_generate"'), x.date+" "+x.kind+" no longer missing");
}
const changed:string[]=[];
const completed:{date:string;kind:string;image:string}[]=[];
const save=async(p:string,obj:unknown)=>fs.writeFile(p,JSON.stringify(obj,null,2)+"\n");
async function render(x:any){
  const stem=x.date+"-"+x.kind;
  const textPath="data/"+(x.kind==="poem"?"generated_poems":"dreams")+"/"+x.date+".json";
  const record=JSON.parse(await fs.readFile(textPath,"utf8"));
  assert.equal(record.date,x.date);
  assert.equal(record.generation.provider,"openai");
  assert.equal(record.generation.language_validation_passed,true);
  assert.ok(record.generation.surface_validation_passed||record.generation.surface_validation_status==="accepted_with_warning");
  assert.equal(await findExistingVisualImage(x.date,x.kind), null);
  const visual=x.kind==="poem"?createPoemVisual(record):createDreamVisual(record);
  visual.visual_prompt += "\n\nDirection for this work: "+x.direction;
  const result=await generateVisualImage(visual);
  if (!result.image_path||result.error) throw Error(stem+": "+result.error);
  assert.equal(result.image_path,"/generated/visuals/"+stem+".webp");
  const image="public"+result.image_path;
  const m=await sharp(image).metadata();
  assert.deepEqual([m.format,m.width,m.height],["webp",768,960]);
  assert.equal((await inspectVisualImageFile(image)).usable,true);
  const metaPath="data/visuals/"+stem+".json";
  await save(metaPath,result);
  if(x.kind==="dream"){
    await save(textPath,{...record,image_path:result.image_path});
    changed.push(textPath);
  }
  changed.push(metaPath,image);
  completed.push({date:x.date,kind:x.kind,image});
  console.log("READY",stem,(await fs.stat(image)).size);
}
try{
  for(let i=0;i<selected.length;i+=2){
    const results=await Promise.allSettled(selected.slice(i,i+2).map(render));
    const failed=results.find(x=>x.status==="rejected");
    if(failed?.status==="rejected") throw failed.reason;
  }
} catch(e){console.error(e instanceof Error?e.message:String(e));process.exitCode=1}
if(completed.length){
  const cols=Math.min(6,completed.length), thumb=150,height=187,cell=209;
  const composite=[];
  for(const [i,x] of completed.entries()){
    const left=i%cols*thumb,top=Math.floor(i/cols)*cell;
    composite.push({input:await sharp(x.image).resize(thumb,height).png().toBuffer(),left,top});
    const label=x.date.slice(5)+" "+x.kind;
    composite.push({input:Buffer.from('<svg width="150" height="22"><text x="6" y="15" font-family="sans-serif" font-size="12" fill="white">'+label+'</text></svg>'),left,top:top+height});
  }
  const sheet=".airbrush-review/"+mode+".webp";
  await sharp({create:{width:cols*thumb,height:Math.ceil(completed.length/cols)*cell,channels:3,background:"#242424"}}).composite(composite).webp({quality:75}).toFile(sheet);
  changed.push(sheet);
}
await fs.writeFile(".airbrush-review/ready-paths.txt",changed.join("\n")+"\n");
console.log("Verified new images",completed.length,"of",selected.length);
