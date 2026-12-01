import http from 'node:http';
http.createServer((req,res)=>{
 if(req.headers.host!=='127.0.0.1:7457' || (req.headers.origin && req.headers.origin!=='http://127.0.0.1:7457')) {res.writeHead(403);res.end('Origin rejected');return;}
 const port=/^\/(api|artifacts|frames)(\/|$)/.test(req.url)?7456:7458;
 const headers={...req.headers,host:`127.0.0.1:${port}`};
 if(headers.origin)headers.origin=`http://127.0.0.1:${port}`;
 if(headers.referer?.startsWith('http://127.0.0.1:7457/'))headers.referer=headers.referer.replace('127.0.0.1:7457',`127.0.0.1:${port}`);
 const upstream=http.request({hostname:'127.0.0.1',port,path:req.url,method:req.method,headers},r=>{res.writeHead(r.statusCode,r.headers);r.pipe(res)});
 upstream.on('error',e=>{res.writeHead(502);res.end('Open Design demarre. Rechargez dans quelques secondes.')});
 req.pipe(upstream);
}).listen(7457,'127.0.0.1',()=>console.log('Open Design UI http://127.0.0.1:7457'));
