// Construye una muestra autónoma sin configuración ni acceso a Firebase.
import {build} from "esbuild"
import fs from "node:fs"
import path from "node:path"
import {Script} from "node:vm"
const logo="data:image/png;base64,"+fs.readFileSync("public/logo-filandia.png","base64")
const result=await build({entryPoints:["src/main.tsx"],bundle:true,minify:true,write:false,outdir:"muestra",jsx:"automatic",define:{"process.env.NODE_ENV":'"production"'},alias:{"firebase/firestore":path.resolve("demo.mjs")},plugins:[{name:"muestra",setup(b){
 b.onResolve({filter:/^(\.\.\/firebase\/config|\.\/config)$/},args=>args.importer.includes("src")?{path:"config",namespace:"fixture"}:undefined)
 b.onResolve({filter:/\/firebase\/AuthContext$/},()=>({path:"auth",namespace:"fixture"}))
 b.onResolve({filter:/\/pages\/PaginaUsuarios$/},()=>({path:path.resolve("src/components/PanelFirmantes.tsx"),namespace:"firmas-demo"}))
 b.onLoad({filter:/.*/,namespace:"firmas-demo"},args=>({loader:"tsx",resolveDir:path.dirname(args.path),contents:'import {PanelFirmantes} from "./PanelFirmantes";export function PaginaUsuarios(){return <><h1>Usuarios</h1><PanelFirmantes/></>}' }))
 b.onResolve({filter:/\/pages\/PaginaLogin$/},()=>({path:"auth",namespace:"fixture"}))
 b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:'export const db="",perfil={uid:"demo",nombre:"Ejemplo local",estado:"activo",rol:"administrador"},AuthProvider=({children})=>children,useAuth=()=>({perfil,usuarioFirebase:{uid:"demo"},logout:()=>alert("Esta vista solo contiene datos ficticios.")}),PaginaLogin=()=>null,PaginaUsuarios=()=>"La administración de usuarios está disponible en la aplicación."'}))
 b.onLoad({filter:/App\.tsx$/},args=>({loader:"tsx",contents:fs.readFileSync(args.path,"utf8").replaceAll("BrowserRouter","HashRouter")}))
}}]})
let js=result.outputFiles.find(x=>x.path.endsWith(".js")).text.replaceAll("/logo-filandia.png",logo).replaceAll(/<\/script/gi,"<\\/script")
const css=result.outputFiles.find(x=>x.path.endsWith(".css")).text
if(js.includes("conciliaciones-bancarias-159ae")||!js.includes("fil.demo.v1")||!css.includes("--menu:"))throw Error("Vista no aislada o incompleta")
new Script(js)
const html='<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;;style-src &apos;unsafe-inline&apos;;script-src &apos;unsafe-inline&apos;;img-src data: blob:;connect-src &apos;none&apos;"><title>Filandia · Vista de ejemplo</title><style>'+css+'</style><body><div style="text-align:center;background:#fff3ca;padding:7px;font-size:13px">Vista local · Solo datos ficticios · Sin conexión a Firebase</div><div id="root"></div><script>'+js+'</script></body></html>'
fs.writeFileSync("../Vista-local.html",html)

