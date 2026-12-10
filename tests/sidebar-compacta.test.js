'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const {init,KEY}=require('../public/assets/js/sidebar');
test('recolhe, reabre e restaura a preferência sem perder o nome do link',()=>{
  const node=extra=>Object.assign({attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}},extra);
  const label=node({tagName:'SPAN',textContent:'Promoções',classList:{contains:()=>false}});
  const icon=node({tagName:'svg'}), a=node({children:[icon,label]});
  const nav={querySelectorAll:()=>[a]};
  const shell={classList:{toggle:(k,v)=>shell[k]=v}};
  const button=node({addEventListener:(k,f)=>button[k]=f});
  const map={'.shell':shell,'#sidebar-collapse':button,'#nav':nav};
  const doc={querySelector:k=>map[k]}, persisted=new Map();
  const storage={getItem:k=>persisted.get(k),setItem:(k,v)=>persisted.set(k,v)};
  init(doc,storage);assert.equal(button.attrs['aria-expanded'],'true');
  button.click();assert.equal(shell['sidebar-compact'],true);assert.equal(persisted.get(KEY),'1');
  assert.equal(a.attrs['aria-label'],'Promoções');assert.equal(button.attrs['aria-label'],'Expandir menu lateral');
  init(doc,storage);assert.equal(button.attrs['aria-expanded'],'false');
  button.click();assert.equal(button.attrs['aria-expanded'],'true');assert.equal(persisted.get(KEY),'0');
});
