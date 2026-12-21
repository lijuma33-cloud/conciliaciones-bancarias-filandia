import {build} from "esbuild"
import test from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
const data=new Map()
globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
let queue=Promise.resolve()
Object.defineProperty(globalThis.navigator,"locks",{value:{request:(_,fn)=>{const r=queue.then(fn);queue=r.catch(()=>{});return r}}})
const result=await build({stdin:{contents:'export * from "./src/firebase/datos";export * from "./src/firebase/seguimiento"',resolveDir:process.cwd()},write:false,bundle:true,platform:"node",format:"esm",alias:{"firebase/firestore":path.resolve("demo.mjs")},plugins:[{name:"sinRed",setup(b){
 b.onResolve({filter:/^\.\/config$/},()=>({path:"config",namespace:"test"}))
 b.onLoad({filter:/.*/,namespace:"test"},()=>({contents:'export const db=""'}))
}}]})
const d=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"))
const id="demo-0",p=(await d.historicoDeCuenta(id))[0].periodo
const r=await d.obtenerUltimaConciliacion(id,p)
test("Dos guardados concurrentes conservan la versión inicial y un solo sucesor",async()=>{
const ambos=await Promise.allSettled([1,2].map(()=>d.guardarNuevaVersionConciliacion({...r,etapa:"Revisión"},1)))
assert.equal(ambos.filter(x=>x.status==="fulfilled").length,1)
assert.deepEqual((await d.versiones(id,p)).map(x=>x.version),[2,1])
})
test("Archivar y restaurar conserva el histórico",async()=>{
const antes=await d.versiones(id,p)
await d.borrarConciliacion(id,p)
assert.equal(await d.obtenerUltimaConciliacion(id,p),null)
await (await d.papelera())[0].restaurar()
assert.deepEqual(await d.versiones(id,p),antes)
assert.equal((await d.obtenerUltimaConciliacion(id,p)).version,2)
})
test("Restaurar la cuenta conserva sus períodos",async()=>{
await d.borrarCuenta(id)
assert.equal(await d.obtenerCuenta(id),null)
await (await d.papelera())[0].restaurar()
assert.equal((await d.obtenerCuenta(id)).id,id)
assert.equal((await d.versiones(id,p)).length,2)
})
test("Cierre y reapertura con motivo",async()=>{
await d.guardarNuevaVersionConciliacion({...r,etapa:"Aprobada"},2)
await d.guardarNuevaVersionConciliacion({...r,etapa:"Cerrada"},3)
await assert.rejects(d.guardarNuevaVersionConciliacion({...r,etapa:"Devuelta"},4))
await d.guardarNuevaVersionConciliacion({...r,etapa:"Devuelta",nota:"Revisión del soporte"},4)
assert.equal((await d.versiones(id,p)).length,5)
})



test("Cada usuario recupera su propio borrador",async()=>{
 await d.guardarBorrador("ana",r,1,null)
 assert.equal((await d.recuperar("ana",id,p)).base,1)
 assert.equal(await d.recuperar("luis",id,p),undefined)
})
test("No se sobrescribe ni se elimina una revisión ajena",async()=>{
 const b=await d.recuperar("ana",id,p)
 const rev=await d.guardarBorrador("ana",r,1,b.revision)
 await assert.rejects(d.guardarBorrador("ana",r,1,b.revision))
 await d.quitarBorrador("ana",id,p,b.revision)
 assert.equal((await d.recuperar("ana",id,p)).revision,rev)
 await d.quitarBorrador("ana",id,p,rev)
 assert.equal(await d.recuperar("ana",id,p),undefined)
})
test("No se admite una versión nueva si archivaron la cuenta en otra sesión",async()=>{
 await d.borrarCuenta(id)
 await assert.rejects(d.guardarNuevaVersionConciliacion(r,5),/archivada/)
 await (await d.papelera())[0].restaurar()
 assert.equal((await d.versiones(id,p)).length,5)
})
test("El borrador masivo pasa a versión 1 solo si sigue vigente",async()=>{
 const periodo="2030-04",uid="masiva",nuevo={...r,periodo,etapa:"Elaboración"}
 const anterior=await d.guardarBorrador(uid,nuevo,0,null)
 const revision=await d.guardarBorrador(uid,nuevo,0,anterior)
 await assert.rejects(d.guardarNuevaVersionConciliacion(nuevo,0,{uid,revision:anterior}),/borrador/)
 assert.equal((await d.recuperar(uid,id,periodo)).revision,revision)
 assert.equal(await d.guardarNuevaVersionConciliacion(nuevo,0,{uid,revision}),1)
 assert.equal(await d.recuperar(uid,id,periodo),undefined)
 assert.equal((await d.obtenerUltimaConciliacion(id,periodo)).version,1)
})
