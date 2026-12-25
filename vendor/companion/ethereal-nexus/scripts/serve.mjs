import http from 'node:http';
import fs from 'node:fs';
const routes=new Map([['/','preview.html'],['/preview.html','preview.html'],['/visual-gallery.html','visual-gallery.html']]);
for(const folder of ['reference','vendor/ethereal-v5/reference']){for(const name of fs.readdirSync(new URL('../'+folder+'/',import.meta.url))){if(name.endsWith('.png'))routes.set('/'+folder+'/'+name,folder+'/'+name)}}
http.createServer((req,res)=>{const file=routes.get(req.url);if(!file){res.writeHead(404);res.end();return}res.setHeader('Content-Type',file.endsWith('.png')?'image/png':'text/html; charset=utf-8');fs.createReadStream(new URL('../'+file,import.meta.url)).pipe(res)}).listen(8765,'127.0.0.1',()=>console.log('http://127.0.0.1:8765'));
