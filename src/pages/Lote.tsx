import {Link} from "react-router-dom"
import {identificarCuenta} from "../engine/archivos"
import {useState} from "react"
import * as XLSX from "xlsx"
import {parseExtractoAgrario} from "../parsers/parseExtractoAgrario"
import {leerTxtLatin1,parseExtractoDavivienda} from "../parsers/parseExtractoDavivienda"
import {parseExtractoBancolombia} from "../parsers/parseExtractoBancolombia"
import {parseLibroSigam} from "../parsers/parseLibroSigam"
import {validar,huella} from "../engine/control"
import {reconciliar} from "../engine/reconciliar"
import {derivarPartidasAnteriores} from "../engine/partidasAnteriores"
import {obtenerUltimaConciliacion,guardarCargaMasiva,periodoAnterior} from "../firebase/datos"
import type {Cuenta,LibroNormalizado,ExtractoNormalizado} from "../types/domain"
type F={nombre:string,id:string,info?:string,h:string,e?:ExtractoNormalizado,l?:LibroNormalizado,aviso?:string}
export function Lote({cuentas,p,uid,refrescar,cargando}:{cargando:boolean,cuentas:Cuenta[],p:string,uid:string,refrescar:()=>void}){
 const [creadas,listar]=useState<Cuenta[]>([])
 const [lista,set]=useState<F[]>([]),[ocupado,busy]=useState(false),[log,msg]=useState<string[]>([])
 async function leer(files:FileList){
 busy(true);msg([]);listar([])
 const filas:F[]=[]
 for(const file of Array.from(files))try{
 const f:F={nombre:file.name,h:await huella(file),id:""}
 if(filas.some(x=>x.h===f.h&&x.nombre===f.nombre))throw Error("Archivo repetido")
 if(/\.txt$/i.test(file.name))f.e=parseExtractoDavivienda(await leerTxtLatin1(file))
 else if(/\.docx$/i.test(file.name)){const a=await parseExtractoAgrario(file);f.e=a.extracto;f.aviso=a.advertencias.map(x=>x.mensaje).join(" ")}
 else{
 const wb=XLSX.read(await file.arrayBuffer(),{type:"array"})
 const filasExcel=XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true})
 const esAgrario=filasExcel.some(row=>{
 const cols=row.map(v=>String(v).normalize("NFD").replace(/[\u0300-\u036f]/g,"").trim().toUpperCase())
 return cols.includes("DIA")&&cols.includes("SALDO")&&cols.includes("VALOR")
 })
 if(esAgrario||(/agrario/i.test(file.name)&&filasExcel.some(row=>row.some(v=>String(v).trim().toUpperCase()==="SALDO ACTUAL"))&&!filasExcel.some(row=>row.some(v=>String(v).trim().toUpperCase()==="DESDE")))){const a=await parseExtractoAgrario(file);f.e=a.extracto;f.aviso=a.advertencias.map(x=>x.mensaje).join(" ")}
 else if(filasExcel.some(row=>row.some(v=>String(v).trim().toUpperCase()==="DESDE")))f.e=parseExtractoBancolombia(wb)
 else f.l=parseLibroSigam(wb)
 }
 const asignacion=identificarCuenta(file.name,cuentas,f.e)
 f.id=asignacion.id
 f.info=asignacion.aviso
 if(filas.some(x=>x.h===f.h)&&((f.e??f.l)!.movimientos.length>0))throw Error("Archivo repetido")
 filas.push(f)
 }catch(e){msg(x=>[...x,file.name+" · "+e])}
 set(filas);busy(false)
 }
 async function procesar(){
 busy(true);msg([]);listar([])
 for(const c of cuentas){
 const par=lista.filter(f=>f.id===c.id)
 if(!par.length)continue
 try{
 const e=par.find(f=>f.e)?.e,l=par.find(f=>f.l)?.l
 if(!e||!l||par.length!==2||c.sinExtracto)throw Error("Requiere un extracto y un libro. Revise la asignación.")
 const actual=await obtenerUltimaConciliacion(c.id,p)
 if(actual)throw Error("Ya existe una conciliación activa. Abra la cuenta para continuar sin sobrescribirla.")
 const prev=await obtenerUltimaConciliacion(c.id,periodoAnterior(p))
 const avisos=validar(c,p,l,e,prev).concat(par.map(f=>f.aviso||"").filter(Boolean))
 if(prev?.ajusteAproximacion?.valor)avisos.push("Revise el ajuste del cierre anterior de "+prev.ajusteAproximacion.valor+" pesos. No se repetirá automáticamente.")
 if(avisos.length&&!confirm([c.enlace,...avisos,"¿Guardar la versión 1 con estas advertencias?"].join("\n")))continue
 const r=reconciliar({previo:prev,cuentaId:c.id,periodo:p,movimientosLibro:l.movimientos,movimientosExtracto:e.movimientos,saldoLibro:l.saldoFinal,saldoExtracto:e.saldoActual,intereses:e.intereses,interesesResumen:e.interesesResumen,saldoInicialLibro:l.saldoAnterior,saldoInicialBanco:e.saldoAnterior,reglas:c.reglasMatching,creadoPor:uid,version:1,partidasAnteriores:derivarPartidasAnteriores(prev)})
 await guardarCargaMasiva({...r,archivos:par.map(x=>x.h)})
 listar(prev=>[...prev,c])
 }catch(e){msg(x=>[...x,c.enlace+" · "+e])}
 }
 busy(false);refrescar()
 }
 return <section onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();if(!ocupado&&!cargando)leer(e.dataTransfer.files)}}>
 <h2>Carga masiva · {p}</h2>
 <div className="guiaArchivos" id="guia-archivos">
   <h3>¿Cómo nombrar los archivos?</h3>
   <p>Use los <strong>últimos cuatro dígitos</strong> de la cuenta, incluidos los ceros iniciales. Por ejemplo, para <strong>0482-6</strong> puede usar <strong>0482</strong> o <strong>4826</strong>. Suba un libro y un extracto del mismo mes sin cambiar la extensión.</p>
   <dl>
     <div><dt>Libro SIGAM · Excel</dt><dd><code>0482_Libros.xlsx</code> <small>.xls o .xlsx</small></dd></div>
     <div><dt>Bancolombia · Excel</dt><dd><code>0482_Extractos_Bancolombia.xlsx</code> <small>.xls o .xlsx</small></dd></div>
     <div><dt>Davivienda · Texto</dt><dd><code>0482_Extractos_Davivienda.txt</code> <small>.txt</small></dd></div>
     <div><dt>Banco Agrario · Excel o Word</dt><dd><code>0482_Extractos_Agrario.xls</code> <small>.xls, .xlsx o .docx</small></dd></div>
   </dl>
   <p>Se admiten libros y extractos sin movimientos con saldos verificables, incluso en cero. Si varias cuentas coinciden, use <strong>Asignar cuenta</strong>. El número del extracto se verifica antes de procesar.</p>
 </div>
 <p>Arrastre los archivos aquí o selecciónelos juntos. Cada cuenta válida se guarda en Elaboración como versión 1, incluso con diferencias. Las conciliaciones activas se conservan.</p>
 <input type="file" aria-label="Libros SIGAM y extractos bancarios" aria-describedby="guia-archivos" multiple disabled={cargando||ocupado} accept=".txt,.docx,.xlsx,.xls" onChange={e=>{if(e.target.files)leer(e.target.files);e.target.value=""}}/>
 {lista.map(f=><p key={f.nombre+f.h}>{f.nombre} · {f.e?.banco||"Libro"} {f.e?.periodo} · <strong>{(f.e??f.l)!.movimientos.length||"Sin"} movimientos</strong> {!f.id&&f.info} <select disabled={cargando||ocupado} value={f.id} onChange={e=>set(lista.map(x=>x===f?{...x,id:e.target.value}:x))}><option value="">Asignar cuenta</option>{cuentas.map(c=><option key={c.id} value={c.id}>{c.banco} · {c.enlace} {c.numeroCuenta}</option>)}</select></p>)}
 <button disabled={cargando||ocupado||!lista.length||lista.some(x=>!x.id)} onClick={procesar}>{ocupado?"Procesando…":"Guardar versiones iniciales"}</button>
 {creadas.map(c=><p key={c.id}>{c.enlace} · Versión 1 guardada · <Link to={"/cuentas/"+c.id+"?anio="+p.slice(0,4)+"&mes="+p.slice(5)}>Abrir para revisar y ajustar</Link></p>)}
 {log.map((x,i)=><p key={i}>{x}</p>)}</section>
}
