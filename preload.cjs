const {contextBridge,ipcRenderer,webUtils}=require('electron');
contextBridge.exposeInMainWorld('studio',{call:(name,data)=>ipcRenderer.invoke('studio',name,data),filePath:file=>webUtils.getPathForFile(file),on:cb=>ipcRenderer.on('update',(_,data)=>cb(data))});
