import React from 'react';
import {createRoot} from 'react-dom/client';
import {Excalidraw} from '@excalidraw/excalidraw';
import '@excalidraw/excalidraw/index.css';
const saved=JSON.parse(localStorage.getItem('motion-studio-drawing')||'null');
createRoot(document.getElementById('root')).render(<div style={{height:'100vh'}}><Excalidraw langCode="fr-FR" initialData={saved} onChange={(elements,appState,files)=>localStorage.setItem('motion-studio-drawing',JSON.stringify({elements,appState:{viewBackgroundColor:appState.viewBackgroundColor},files}))}/></div>);
