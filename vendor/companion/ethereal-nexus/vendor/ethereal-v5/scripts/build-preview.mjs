import fs from 'node:fs';
const root=new URL('../',import.meta.url);let read=p=>fs.readFileSync(new URL(p,root),'utf8');
// All modules are local and intentionally simple. Inline in dependency order for file:// use.
let names=['entities','evolution','themes','animation-engine','child-agents','renderers','studio','preview-controller'];
let bundle=names.map(n=>read('src/'+n+'.mjs').replace(/^import .*;\s*$/gm,'').replace(/^export \{W,H\};\s*$/gm,'').replace(/^export /gm,'')).join('\n');
bundle=bundle.replace('/*__REFERENCES__*/{}',read('reference/sprites.json').trim());
fs.writeFileSync(new URL('preview.html',root),read('preview-template.html').replace('/*__BUNDLE__*/',()=>bundle));
console.log('Built self-contained preview.html');
