'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..'),source=fs.readFileSync(path.join(root,'ui/components.js'),'utf8');
const sprite=fs.readFileSync(path.join(root,'ui/icons.svg'),'utf8');
const symbols=[...sprite.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map(m=>m[1]);

// Small DOM double for shared icon construction. Browser behavior is covered
// separately by icons.e2e.cjs against the actual UI and native controls.
function components(){
 class Element{
  constructor(tag){this.tagName=tag;this.children=[];this.attributes={};this.dataset={};this.classes=new Set();this.classList={add:name=>this.classes.add(name)};}
  setAttribute(name,value){this.attributes[name]=String(value)}
  getAttribute(name){return this.attributes[name]??null}
  append(...nodes){for(const node of nodes){node.parent=this;this.children.push(node)}}
  prepend(node){node.parent=this;this.children.unshift(node)}
  remove(){this.parent.children.splice(this.parent.children.indexOf(this),1)}
  querySelectorAll(selector){assert.equal(selector,':scope > svg.icon');return this.children.filter(n=>n.tagName==='svg'&&n.classes.has('icon'))}
  addEventListener(){}
 }
 const document={createElement:tag=>new Element(tag),createElementNS:(_ns,tag)=>new Element(tag),querySelectorAll:()=>[],getElementById:()=>new Element('div'),addEventListener(){}};
 const context={document,window:{}};vm.runInNewContext(source,context);return {UI:context.window.UI,document};
}

test('decorative icons remain hidden and replacement preserves labels and nested help',()=>{
 const {UI,document}=components(),button=document.createElement('button'),label=document.createElement('span'),help=UI.info('Durée','En secondes.');
 button.append(label,help);UI.setIcon(button,'play');UI.setIcon(button,'pause');
 assert.equal(button.children.length,3);assert.equal(button.children[1],label);assert.equal(button.children[2],help);
 const svg=button.children[0];assert.equal(svg.getAttribute('aria-hidden'),'true');assert.equal(svg.getAttribute('focusable'),'false');assert.equal(svg.children[0].getAttribute('href'),'icons.svg#pause');
 assert.equal(help.type,'button');assert.equal(help.getAttribute('aria-label'),'À propos de Durée');assert.equal(help.children.length,1);
 UI.setIcon(button,null);assert.deepEqual(button.children,[label,help]);
});

test('sprite contains unique, drawable symbols including the agreed hardware API',()=>{
 assert.equal(new Set(symbols).size,symbols.length);
 for(const name of ['cpu','memory-stick','hard-drive','gpu','circuit-board','monitor','settings-2','refresh-cw','folder','download','play','check','circle-help','triangle-alert','book-open','box'])assert.ok(symbols.includes(name),name);
 for(const match of sprite.matchAll(/<symbol\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g))assert.match(match[2],/<(?:path|circle|rect|line|polyline|polygon|ellipse)\b/,match[1]);
 assert.doesNotMatch(sprite,/<script|<foreignObject|\son\w+=|(?:href|src)="https?:/i);
});

test('semantic mappings resolve to bundled symbols and do not decorate arbitrary values',()=>{
 const {UI}=components();
 for(const [method,names] of Object.entries({actionIcon:['Importer','Ouvrir','Installer','Choisir','Rendre','MP4','GIF','Détourer'],featureIcon:['Projet','Atelier','Production','Calque','Audio','Styles','Compétences'],fieldIcon:['Opacité','Rotation','Zoom','Luminosité','Volume','Amortissement'],toolIcon:['three','gsap','lottie','remotion','hyperframes','blender','comfy','rembg','realesrgan'],styleIcon:['auto','editorial','paper','blueprint','kinetic','cartoon','pixel','product','data']})){
  for(const name of names)assert.ok(symbols.includes(UI[method](name)),method+' '+name);
 }
 for(const value of ['720p','4K','120','Mon film','constructor','toString','__proto__'])for(const method of ['actionIcon','featureIcon','fieldIcon'])assert.equal(UI[method](value),undefined);
 assert.equal(UI.toolIcon('future-tool'),'book-open');assert.equal(UI.styleIcon('unknown'),'wand-sparkles');
});

test('static icon references exist and hardware hooks remain optional and correctly ordered',()=>{
 const html=fs.readFileSync(path.join(root,'ui/index.html'),'utf8'),app=fs.readFileSync(path.join(root,'ui/app.js'),'utf8'),studio=fs.readFileSync(path.join(root,'ui/studio-ui.js'),'utf8');
 for(const [,name] of html.matchAll(/data-icon="([^"]+)"/g))assert.ok(symbols.includes(name),name);
 assert.match(html,/<link[^>]*href="hardware.css"/);assert.ok(html.indexOf('src="hardware-ui.js"')<html.indexOf('src="app.js"'));
 assert.match(app,/setupProductionUI\(\);if\(typeof setupHardwareUI==='function'\)/);
 assert.match(studio,/typeof hardwareTools==='function'\?hardwareTools\(\):toolsV4\(\)/);
});
