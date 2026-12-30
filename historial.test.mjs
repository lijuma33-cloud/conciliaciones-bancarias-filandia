import {build} from "esbuild"
import test from "node:test"
import assert from "node:assert/strict"
import path from "node:path"
const data=new Map()
globalThis.localStorage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)}
let queue=Promise.resolve()
Object.defineProperty(globalThis.navigator,"locks",{value:{request:(_,fn)=>{const r=queue.then(fn);queue=r.catch(()=>{});return r}}})
const result=await build({stdin:{contents:'export * from "./src/firebase/datos";export * from "./src/firebase/seguimiento";export * from "./src/firebase/entreCuentas";export * from "./src/engine/entreCuentas"',resolveDir:process.cwd()},write:false,bundle:true,platform:"node",format:"esm",alias:{"firebase/firestore":path.resolve("demo.mjs")},plugins:[{name:"sinRed",setup(b){
 b.onResolve({filter:/^\.\/config$/},()=>({path:"config",namespace:"test"}))
 b.onLoad({filter:/.*/,namespace:"test"},()=>({contents:'export const db=""'}))
}}]})
const d=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"))
const id="demo-0",p=(await d.historicoDeCuenta(id))[0].periodo
const r=await d.obtenerUltimaConciliacion(id,p)
test("Dos guardados concurrentes conservan la versión inicial y un solo sucesor",async()=>{
const ambos=await Promise.allSettled([1,2].map(()=>d.guardarNuevaVersionConciliacion({...r,etapa:"Elaboración"},1)))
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
test("Reabrir sin justificación conserva los importes y el historial",async()=>{
await d.guardarNuevaVersionConciliacion({...r,etapa:"Elaboración"},2)
await assert.rejects(d.guardarNuevaVersionConciliacion({...r,etapa:"Cerrada",verificado:true,saldoPendiente:0.01},3))
await d.guardarNuevaVersionConciliacion({...r,etapa:"Cerrada",verificado:true},3)
await assert.rejects(d.guardarNuevaVersionConciliacion({...r,etapa:"Elaboración"},4))
await assert.rejects(d.borrarConciliacion(id,p))
await d.guardarNuevaVersionConciliacion({...r,etapa:"Devuelta",saldoLibro:1},4)
const abierta=await d.obtenerUltimaConciliacion(id,p)
assert.equal(abierta.saldoLibro,r.saldoLibro)
assert.equal(abierta.verificado,false)
assert.equal((await d.versiones(id,p))[1].verificado,true)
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

test("Carga masiva con diferencia, ajuste, papelera, nueva carga y recuperación sin mezclar historiales",async()=>{
 const periodo="2031-11",uid="operador"
 const inicial={...r,periodo,estado:"CON_DIFERENCIAS",saldoPendiente:-55,saldoLibro:945,saldoExtracto:1000}
 assert.equal(await d.guardarCargaMasiva(inicial),1)
 const uno=await d.obtenerUltimaConciliacion(id,periodo)
 assert.equal(uno.etapa,"Elaboración")
 assert.equal(uno.saldoPendiente,-55)
 await assert.rejects(d.guardarCargaMasiva(inicial))
 const ajuste={...uno,saldoPendiente:0,saldoLibro:1000,estado:"CONCILIADA"}
 const revision=await d.guardarBorrador(uid,ajuste,1,null)
 assert.equal(await d.guardarNuevaVersionConciliacion(ajuste,1,{uid,revision}),2)
 assert.equal(await d.recuperar(uid,id,periodo,uno.ciclo),undefined)
 const dos=await d.obtenerUltimaConciliacion(id,periodo)
 await assert.rejects(d.borrarConciliacion(id,periodo,uno))
 const rev=await d.guardarBorrador(uid,dos,2,null)
 await d.borrarConciliacion(id,periodo,dos,uid,rev)
 assert.equal(await d.recuperar(uid,id,periodo,uno.ciclo),undefined)
 const observado=await new Promise(resolve=>{
   const cancelar=d.observarPeriodo(id,periodo,v=>{cancelar();resolve(v)})
 })
 assert.equal(observado,0)
 assert.deepEqual(await d.versiones(id,periodo),[])
 assert.equal((await d.historicoDeCuenta(id)).some(x=>x.periodo===periodo),false)
 assert.equal(await d.guardarCargaMasiva(inicial),1)
 const nueva=await d.obtenerUltimaConciliacion(id,periodo)
 assert.notEqual(nueva.ciclo,uno.ciclo)
 assert.deepEqual((await d.versiones(id,periodo)).map(v=>v.version),[1])
 await assert.rejects(d.guardarNuevaVersionConciliacion(uno,1))
 const anterior=async()=> (await d.papelera()).find(x=>x.nombre.includes(periodo)&&x.nombre.includes("v2"))
 await assert.rejects((await anterior()).restaurar(),/activa/)
 await d.borrarConciliacion(id,periodo,nueva)
 await (await anterior()).restaurar()
 assert.deepEqual((await d.versiones(id,periodo)).map(v=>v.version),[2,1])
 assert.equal((await d.obtenerUltimaConciliacion(id,periodo)).saldoPendiente,0)
 assert.ok((await d.papelera()).some(x=>x.nombre.includes(periodo)&&x.nombre.includes("v1")))
})

test("La gestión conjunta comparte fecha y plazo, conserva la individual y omite partidas ajenas",async()=>{
 const g={fechaGestion:"2026-11-18",fecha:"18/11/2026",nota:"Solicitud",responsable:"Equipo",periodo:"2026-11",ciclo:"inicial",solucion:"",plazo:"2026-11-23",soporte:"",uid:"a",autor:"Prueba"}
 const leer=()=>new Promise(resolve=>{const cancelar=d.gestiones(m=>{cancelar();resolve(m)},()=>{})})
 await d.registrarGestiones(["uno"],g)
 assert.equal(await d.registrarGestiones(["uno","dos","dos"],{...g,nota:"Recordatorio"}),2)
 const mapa=await leer()
 assert.equal(mapa.get("uno").length,2)
 assert.equal(mapa.get("dos").length,1)
 assert.equal(mapa.get("uno")[0].lote,mapa.get("dos")[0].lote)
 assert.equal(mapa.get("dos")[0].fechaGestion,g.fechaGestion)
 assert.equal(mapa.get("uno")[0].plazo,g.plazo)
 assert.equal(mapa.get("uno")[1].nota,"Solicitud")
 await assert.rejects(d.registrarGestiones(["tres"],{...g,nota:" "}))
 assert.equal((await leer()).has("tres"),false)
 const usuario={uid:"b",rol:"operador"}
 const anterior=mapa.get("uno")[0]
 await d.cambiarGestion(anterior,usuario,"parcial","2025-01-01")
 const parcial=(await leer()).get("uno")[0]
 assert.equal(parcial.fechaParcial,"2025-01-01")
 assert.equal(parcial.solucion,"")
 await assert.rejects(d.cambiarGestion(anterior,usuario,"resolver","2025-01-02"))
 await d.cambiarGestion(parcial,usuario,"resolver","2025-01-02")
 const final=(await leer()).get("uno")[0]
 assert.equal(final.solucion,"2025-01-02")
 await assert.rejects(d.cambiarGestion(final,usuario,"borrar",""))
 await d.cambiarGestion(final,{...usuario,rol:"administrador"},"borrar","")
 assert.equal((await leer()).get("uno")[0].nota,"Solicitud")
 assert.equal((await leer()).get("dos")[0].solucion,"")
})

test("Reabre una migración verificada solo en el detalle sin perder la versión cero",async()=>{
 const periodo="2031-12",ruta="cuentas/"+id+"/conciliaciones/"+periodo
 const [key,valor]=[...data.entries()].find(([,v])=>v.includes("cuentas/"))
 const docs=JSON.parse(valor)
 docs[ruta]={estado:r.estado,version:0,saldoLibro:r.saldoLibro,saldoExtracto:r.saldoExtracto,saldoPendiente:r.saldoPendiente}
 docs[ruta+"/versiones/0"]={...r,periodo,version:0,verificado:true,verificadoPor:"Administrador"}
 data.set(key,JSON.stringify(docs))
 const antigua=await d.obtenerUltimaConciliacion(id,periodo)
 assert.equal(antigua.verificado,true)
 await d.guardarNuevaVersionConciliacion({...antigua,etapa:"Devuelta",verificado:false},0)
 const lista=await d.versiones(id,periodo)
 assert.deepEqual(lista.map(x=>x.version),[1,0])
 assert.equal(lista[0].verificado,false)
 assert.equal(lista[0].verificadoPor,undefined)
 assert.equal(lista[1].verificado,true)
})

test("Firmantes compartidos en tiempo real con control de cambios concurrentes",async()=>{
 const leer=()=>new Promise((resolve,reject)=>{const salir=d.observarFirmas(x=>{salir();resolve(x)},reject)})
 const anterior=await leer()
 assert.equal(anterior.revision,0)
 const nombres=anterior.firmantes.map((f,i)=>({...f,nombre:"Firma "+i}))
 await d.guardarFirmas(nombres,0,"demo")
 assert.deepEqual((await leer()).firmantes,nombres)
 await assert.rejects(d.guardarFirmas(nombres,0,"otra"))
 await assert.rejects(d.guardarFirmas([],1,"demo"))
 nombres[1]={nombre:"Nuevo nombre",rol:"Nuevo cargo"}
 await d.guardarFirmas(nombres,1,"demo")
 assert.deepEqual(await leer().then(x=>x.firmantes),nombres)
})

test("Resolver en grupo respeta revisiones, fechas parciales y partidas ajenas",async()=>{
 const u={uid:"b",rol:"operador"}
 const leer=()=>new Promise(resolve=>{const cancelar=d.gestiones(m=>{cancelar();resolve(m)},()=>{})})
 await d.registrarGestiones(["a1","a2","a3"],{...u,nota:"Verificar",responsable:"Caja",solucion:"",fecha:"01/01/2025",plazo:"2025-01-02"})
 const m=await leer(),a=m.get("a1")[0],b=m.get("a2")[0]
 await d.cambiarGestion(b,u,"parcial","2025-01-02")
 await assert.rejects(d.resolverGestiones([a,b],u,"2025-01-03"))
 assert.equal((await leer()).get("a1")[0].solucion,"")
 const parcial=(await leer()).get("a2")[0]
 assert.equal(await d.resolverGestiones([a,a,parcial],u,"2025-01-03"),2)
 const fin=await leer()
 for(const k of ["a1","a2"]){
   assert.equal(fin.get(k).length,1)
   assert.equal(fin.get(k)[0].solucion,"2025-01-03")
 }
 assert.equal(fin.get("a2")[0].fechaParcial,"2025-01-02")
 assert.equal(fin.get("a3")[0].solucion,"")
})

test("Recuperar una versión crea otra sin borrar el historial ni copiar la verificación",async()=>{
 const cuentaId=id,p="2021-03", original={...r,periodo:p,cuentaId,ciclo:"prueba",saldoLibro:120,etapa:"Elaboración",verificado:false}
 await d.guardarNuevaVersionConciliacion(original,0)
 await d.guardarNuevaVersionConciliacion({...original,saldoLibro:300},1)
 const [actual,v1]=await d.versiones(cuentaId,p)
 assert.throws(()=>d.prepararRecuperacion({...actual,verificado:true},v1))
 assert.throws(()=>d.prepararRecuperacion(actual,{...v1,ciclo:"otro"}))
 const copia=d.prepararRecuperacion(actual,{...v1,verificado:true,verificadoPor:"Anterior"})
 assert.equal(copia.verificado,false)
 assert.equal(copia.verificadoPor,undefined)
 await d.guardarNuevaVersionConciliacion(copia,actual.version)
 assert.deepEqual((await d.versiones(cuentaId,p)).map(x=>[x.version,x.saldoLibro]),[[3,120],[2,300],[1,120]])
})

test("Las relaciones reservan cada partida una vez, registran gestión y solución sin alterar saldos",async()=>{
 const u={uid:"aux",nombre:"Prueba",rol:"auxiliar"}
 const filas=await Promise.all(["demo-0","demo-1"].map(async id=>({c:{id,banco:"Ejemplo",enlace:id},ultima:await d.obtenerUltimaConciliacion(id,p)})))
 const [a,b]=filas.map(({c,ultima},i)=>({cuenta:c.id,nombre:c.id,periodo:p,version:ultima.version,ciclo:ultima.ciclo??"inicial",k:c.id+"xx",tipo:i?"PLNB":"PBNL",valor:1100,fecha:"2026-11-02",ref:"",texto:"Pago"}))
 const c=d.detectar([a,b],d.inicial,[]).lista[0]
 const leer=(obs)=>new Promise(resolve=>{const cancelar=obs(m=>{cancelar();resolve(m)},()=>{})})
 const actualizar=async()=>{
   const mapa=await leer(d.gestiones)
   return d.detectar([a,b].map(x=>({...x,g:mapa.get(x.k)?.[0]})),d.inicial,await leer(d.observarCruces)).lista[0]
 }
 await d.decidir(c,u,"Revisar después")
 await d.decidir(await actualizar(),u,"Confirmada")
 const otra=d.detectar([a,{...b,k:"otra"}],d.inicial,[]).lista[0]
 await assert.rejects(d.decidir(otra,u,"Confirmada"),/ya utiliza/)
 await d.decidir(await actualizar(),u,"Gestionar",{responsable:"Equipo",nota:"Revisar",plazo:"2026-11-05",solucion:""})
 await d.decidir(await actualizar(),u,"Resolver",{solucion:"2025-01-01"})
 const final=await actualizar()
 assert.equal(final.estado,"Solucionada")
 assert.ok(final.xs.every(x=>x.g.solucion==="2025-01-01"))
 await assert.rejects(d.revertirDecision(final.d,u),/administrador/)
 await d.revertirDecision(final.d,{...u,rol:"administrador"})
 await d.decidir(otra,u,"Confirmada")
 assert.equal((await leer(d.observarEventos)).length,6)
 for(const x of filas)assert.deepEqual(await d.obtenerUltimaConciliacion(x.c.id,p),x.ultima)
})
