'use strict';
const test=require('node:test'),assert=require('node:assert/strict');const {inspect,versions}=require('../scripts/repository.cjs');
test('publishing rejects account files, credentials, binaries and secrets',()=>{for(const n of ['.env','.env.local','.mcp.json','bridge.json','foo/private.key','release.exe','model.onnx'])assert.throws(()=>inspect(n,Buffer.from('x')),n);assert.throws(()=>inspect('code.js',Buffer.from('ghp_'+'a'.repeat(40))));assert.throws(()=>inspect('code.js',Buffer.from('-----BEGIN '+'PRIVATE KEY-----')))});
test('publishing accepts application sources, plugin manifest and UI assets',()=>{for(const n of ['main.cjs','.claude-plugin/marketplace.json','plugin/library/paper/SKILL.md','ui/fonts/SourceSans3.woff2'])assert.doesNotThrow(()=>inspect(n,Buffer.from('source')));assert.match(versions(),/^\d+\.\d+\.\d+$/)});
test('publishing scans UTF-16 and binary payloads instead of skipping NUL bytes',()=>{
 const fake='ghp_'+'a'.repeat(40),le=Buffer.from(fake,'utf16le'),be=Buffer.from(le).swap16();
 for(const bytes of [le,be,Buffer.concat([Buffer.from([255,254]),le]),Buffer.concat([Buffer.from([254,255]),be]),Buffer.concat([Buffer.from([0]),Buffer.from(fake)])])assert.throws(()=>inspect('export.txt',bytes),/Secret potentiel/);
});
