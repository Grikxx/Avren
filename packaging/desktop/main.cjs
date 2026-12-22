const {app,BrowserWindow,session,shell,Menu}=require("electron")
const fs=require("node:fs")
const path=require("node:path")
const {pathToFileURL}=require("node:url")
const setup=pathToFileURL(path.join(__dirname,"setup.html")).href
let server
function parse(address){
  try{
    const url=new URL(address)
    if(url.username||url.password||url.pathname!=="/"||url.search||url.hash)return
    if(url.protocol==="https:" || (url.protocol==="http:" && ["127.0.0.1","localhost"].includes(url.hostname)))return url.origin
  }catch{}
}
app.whenReady().then(()=>{
  const config=path.join(app.getPath("userData"),"server.txt")
  if(fs.existsSync(config)) server=parse(fs.readFileSync(config,"utf8"))
  session.defaultSession.setPermissionRequestHandler((_wc,_permission,reply)=>reply(false))
  session.defaultSession.setPermissionCheckHandler(()=>false)
  session.defaultSession.on("will-download",(event,item,contents)=>{
    // Permit only text exports created by this Avren origin. Keep Electron’s save dialog.
    if (!server || !contents || new URL(contents.getURL()).origin!==server ||
        !item.getURL().startsWith("blob:"+server+"/") ||
        !/\.(json|lrc|csv)$/i.test(item.getFilename()) ||
        !["application/json","text/plain","text/csv"].includes(item.getMimeType())) event.preventDefault()
  })
  const win=new BrowserWindow({width:1350,height:875,minWidth:360,minHeight:530,autoHideMenuBar:true,
    backgroundColor:"#101012",icon:path.join(__dirname,"icon.png"),
    webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,webviewTag:false}})
  const showSetup=()=>win.loadURL(setup)
  function visit(){
    if(!server)return showSetup()
    win.loadURL(server).catch(showSetup)
  }
  const web=win.webContents
  web.on("will-navigate",(event,address)=>{
    const url=new URL(address)
    if(server && url.origin===server)return
    event.preventDefault()
    if(web.getURL()===setup && url.protocol==="avren:" && url.host==="connect"){
      server=parse(url.searchParams.get("address"))
      if(server){fs.writeFileSync(config,server);visit()}
    }
  })
  web.on("will-redirect",(event,address)=>{if(new URL(address).origin!==server)event.preventDefault()})
  web.setWindowOpenHandler(({url})=>{
    const target=new URL(url)
    if(target.protocol==="https:" && ["www.youtube.com","console.cloud.google.com","policies.google.com"].includes(target.hostname))void shell.openExternal(url)
    return {action:"deny"}
  })
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {label:"Avren",submenu:[{label:"Change server",accelerator:"CmdOrCtrl+Shift+S",click:showSetup},{role:"reload"},{role:"togglefullscreen"},{role:"quit"}]},
    {role:"editMenu"}
  ]))
  visit()
})
app.on("window-all-closed",()=>app.quit())
