import fs from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";
const source = fs.readFileSync("public/app.js", "utf8");
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const element = () => ({
  children: [], append(...items) { this.children.push(...items); },
  setAttribute() {}, remove() {},
});
let pause, failed = false;
const sent = [], parts = [];
const ctx = {
  document: {body: element(), createElement: element},
  modal: {open: true, close(){ this.open = false; }},
  d: {id:"taran"}, busy:false, draining:false, saveQueue:[], page:"Tasks",
  crypto, setTimeout, notify(){},
  FileReader: class { readAsDataURL(){ this.result="data:,YQ=="; this.onload(); } },
  async requestData(action,{file}){
    parts.push(file.index);
    if(parts.length === 1) await new Promise(resolve => pause = resolve);
    if(file.index === 1 && !failed) {
      failed = true;
      throw Object.assign(Error("Interrupted"), { status:400 });
    }
    return {ticket:"part" + file.index};
  },
  async api(action,payload){ sent.push(payload); return true; }
};
vm.runInNewContext(section("const PART =", "async function removeParts") +
  source.slice(source.indexOf("const uploads = new Set()")) +
  section("document.onsubmit =", "  const action = f.dataset.form;") + "};", ctx);
function submit(name,size){
  const file = {name,size,type:"video/mp4",slice(){}};
  ctx.document.onsubmit({ preventDefault(){}, target:{
    dataset:{form:"update"},remove(){}, elements:{
      attachment:{files:[file]},text:{value:name},to:{value:"mithilesh"},
    },
  }});
  assert.equal(ctx.modal.open,false);
}
submit("large",3145729);
submit("small",100);
await new Promise(setImmediate);
assert.equal(sent.length,0);
ctx.modal.open=true;
pause();
await new Promise(setImmediate);
assert.equal(sent[0].text,"small");
const first = ctx.document.body.children[0].children[0];
first.children.find(b=>b.textContent==="Retry").onclick();
await new Promise(setImmediate);
assert.equal(sent[1].text,"large");
assert.equal(sent[1].to,"mithilesh");
assert.deepEqual(parts,[0,1,0,1]);
assert.equal(ctx.modal.open,true);
console.log("Background upload queue checks passed");
