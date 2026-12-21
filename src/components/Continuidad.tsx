import {useMemo,useState} from "react"
import * as XLSX from "xlsx"
import type {ResultadoConciliacion as R,PartidaAnterior as P,LibroNormalizado as Libro,Usuario} from "../types/domain"
import {parseLibroSigam} from "../parsers/parseLibroSigam"
import {compararLibros,revisarLibro,efectoCambio,regularizar,indicadores} from "../engine/continuidad"
import {fmtCOP as cop} from "../utils/normalizacion"
import {centavos} from "../engine/totales"
import {periodoAnterior} from "../firebase/datos"

const resta=(a:number,b:number)=>(centavos(a)-centavos(b))/100
export function Continuidad({r,prev,periodo,numero,libro,banco}:{r:R|null,prev:R|null,periodo:string,numero?:string,libro?:number,banco?:number}){
 const [nuevo,cargar]=useState<Libro>()
 const [original,origen]=useState<Libro>()
 const [inicioComprobado,comprobar]=useState<number>()
 const [error,avisar]=useState("")
 const mes=periodoAnterior(periodo)
 const ant=r?r.apertura?.previo:prev?{libro:prev.saldoLibro,banco:prev.saldoExtracto,ajuste:prev.ajusteAproximacion?.valor??0,version:prev.version,ciclo:prev.ciclo}:undefined
 const inicio=r?r.apertura?.libro??inicioComprobado:libro
 const iniBanco=r?r.apertura?.banco:banco
 const base=prev&&(!ant||(prev.version===ant.version&&prev.ciclo===ant.ciclo))?prev:null
 const cierre=ant?.libro??base?.saldoLibro
 const ajuste=ant?.ajuste??base?.ajusteAproximacion?.valor??0
 const cambios=useMemo(()=>{
   if(!nuevo)return null
   const movimientos=base?.libroOriginal?JSON.parse(base.libroOriginal):original?.movimientos
   return movimientos?compararLibros(movimientos,nuevo.movimientos):null
 },[base?.libroOriginal,original,nuevo])
 const anterior=ant?.banco??base?.saldoExtracto
 const dif=inicio!=null&&cierre!=null?resta(inicio,cierre):null
 const difBanco=iniBanco!=null&&anterior!=null?resta(iniBanco,anterior):null
 async function leer(f:File,antiguo:boolean){
   const guardar=antiguo?origen:cargar
   guardar(undefined);avisar("")
   try{
     const l=parseLibroSigam(XLSX.read(await f.arrayBuffer(),{type:"array"}))
     revisarLibro(l,mes,numero)
     if(antiguo&&cierre!=null&&resta(l.saldoFinal,cierre)!==0)throw Error("El saldo del original no coincide con el cierre guardado.")
     guardar(l)
   }catch(e){avisar(String(e))}
 }
 if(!prev&&!ant&&!r?.diferenciaApertura)return null
 return <section className="continuidad">
   <strong>Continuidad con {mes}</strong>
   {ant&&!base&&<p role="alert">Cambió la versión del mes anterior. Se conserva la apertura utilizada en esta conciliación.</p>}
   <div className="resumen-apertura">
     {dif!=null&&<span>Variación del libro <b>{cop(dif)}</b></span>}
     {difBanco!=null&&<span>Variación del banco <b>{cop(difBanco)}</b></span>}
     <span>Ajuste previo <b>{cop(ajuste)}</b></span>
   </div>
   {(!!dif||!!difBanco||!!ajuste||!!r?.diferenciaApertura)&&<p role="status">Revise el arrastre antes de cerrar. El ajuste anterior ya afectó el cierre previo y no se repite automáticamente.</p>}
   <details>
     <summary>Revisar cambios del mes anterior</summary>
     <p>Cierre del libro {cierre==null?"sin dato":cop(cierre)} · Apertura {inicio==null?"sin dato":cop(inicio)}. Cierre del banco {anterior==null?"sin dato":cop(anterior)} · Apertura {iniBanco==null?"sin dato":cop(iniBanco)}.</p>
     {r?.diferenciaApertura!=null&&<p>Diferencia inicial antes de regularizar {cop(r.diferenciaApertura)}. El efecto de excluir el ajuste previo es {cop(-ajuste)}.</p>}
     {r&&r.apertura?.libro==null&&<label>Comprobar la apertura con el libro de {periodo} (solo consulta)
       <input type="file" accept=".xlsx,.xls" onChange={async e=>{
         const f=e.target.files?.[0];e.target.value="";if(!f)return
         comprobar(undefined);avisar("")
         try{
           const l=parseLibroSigam(XLSX.read(await f.arrayBuffer(),{type:"array"}))
           revisarLibro(l,periodo,numero)
           if(resta(l.saldoFinal,r.saldoLibro)!==0)throw Error("El saldo final no coincide con esta conciliación.")
           comprobar(l.saldoAnterior)
         }catch(e){avisar(String(e))}
       }}/>
     </label>}
     {!base?.libroOriginal&&<label>Libro original de {mes} (sin detalle guardado) <input type="file" accept=".xls,.xlsx" onChange={e=>{const f=e.target.files?.[0];if(f)void leer(f,true);e.target.value=""}}/></label>}
     <label>Libro actualizado de {mes} <input type="file" accept=".xls,.xlsx" onChange={e=>{const f=e.target.files?.[0];if(f)void leer(f,false);e.target.value=""}}/></label>
     {error&&<p role="alert">{error}</p>}
     {nuevo&&<>
       <p>Saldo actualizado {cop(nuevo.saldoFinal)} {cierre!=null&&" · Cambio frente al cierre "+cop(resta(nuevo.saldoFinal,cierre))}</p>
       {cambios?<><p>{cambios.length} diferencias por referencia. Las referencias repetidas sin coincidencia única se muestran por separado.</p>
         {cambios.map((c,i)=><p key={i}><b>{c.tipo}</b> · {[c.antes,c.ahora].filter(Boolean).map(x=>x!.fecha+" · "+x!.referencia+" · "+x!.descripcion+" "+(x!.detalle||"")+" · "+cop(x!.valor)).join(" → ")}</p>)}</>:<p>Falta el original para identificar movimientos añadidos, retirados o modificados.</p>}
       <p>Posibles coincidencias de partidas bancarias pendientes con el libro actualizado (hasta $1 de diferencia). Confirme el soporte antes de regularizar.</p>
       {r?.partidasConciliatorias.filter(p=>!p.matched&&p.id.startsWith("prev-")&&["CBNL","PBNL","REND"].includes(p.tipo)).map(p=>{
         const candidatos=nuevo.movimientos.filter(m=>Math.abs(centavos(m.valor)-centavos(p.valorAbsoluto)*(p.tipo==="PBNL"?-1:1))<=100)
         return candidatos.length?<p key={p.id}>{p.tipo} · {p.descripcion} · {cop(p.valorAbsoluto)} → {candidatos.map(m=>m.fecha+" · "+m.descripcion+" · "+cop(m.valor)+" (diferencia absoluta "+cop(Math.abs(resta(Math.abs(m.valor),p.valorAbsoluto)))+")").join(" / ")}</p>:null
       })}
     </>}
   </details>
   {r&&!!r.diferenciaApertura&&indicadores(r).mes===0&&!!indicadores(r).heredada&&<p><strong>{r.pendientesExtracto.length+r.pendientesLibro.length?"El mes proyecta cero al clasificar los pendientes por naturaleza.":"Los movimientos del mes cuadran."}</strong> La diferencia heredada sigue pendiente.</p>}
   {r?.regularizaciones?.map((a,i)=><p key={i}>{a.usuario} · {new Date(a.fecha).toLocaleString("es-CO")} · {a.antes.tipo} {a.antes.descripcion} {cop(a.antes.valorAbsoluto)} → {a.despues?a.despues.tipo+" "+cop(a.despues.valorAbsoluto):"Retirada"} · {a.motivo} · Efecto {cop(a.efecto)}</p>)}
 </section>
}

export function Regularizar({r,p,perfil,aplicar}:{r:R,p:P,perfil:Usuario,aplicar:(v:R)=>void}){
 const [accion,cambiar]=useState("editar")
 const [tipo,elegir]=useState(p.tipo)
 const [valor,asignar]=useState(String(p.valorAbsoluto))
 const [motivo,justificar]=useState("")
 const [error,avisar]=useState("")
 const quitar=accion==="retirar"
 const despues=quitar?null:{...p,tipo,valorAbsoluto:Number(valor)}
 const efecto=efectoCambio(p,despues)
 const heredada=indicadores(r).heredada
 return <details className="regularizar">
   <summary>Regularizar</summary>
   <select aria-label="Acción" value={accion} onChange={e=>cambiar(e.target.value)}><option value="editar">Corregir tipo o valor</option><option value="retirar">Retirar del arrastre</option></select>
   {!quitar&&<><select aria-label="Tipo corregido" value={tipo} onChange={e=>elegir(e.target.value as P["tipo"])}>{["CLNB","CBNL","PLNB","PBNL","REND"].map(t=><option key={t}>{t}</option>)}</select>
   <input aria-label="Valor corregido" type="number" min="0.01" step="0.01" value={valor} onChange={e=>asignar(e.target.value)}/></>}
   <input placeholder="Motivo y soporte" value={motivo} onChange={e=>justificar(e.target.value)}/>
   <p>Efecto {cop(efecto)} · Diferencia resultante {cop(resta(r.saldoPendiente,-efecto))}{heredada!=null&&" · Heredada "+cop(resta(heredada,-efecto))}</p>
   <button disabled={!motivo.trim()||(!quitar&&(!Number(valor)||Number(valor)<=0||Math.abs(Number(valor)*100-centavos(Number(valor)))>0.0001||tipo===p.tipo&&Number(valor)===p.valorAbsoluto))} onClick={()=>{
     if(!confirm("¿Regularizar solo en "+r.periodo+"? El cierre anterior se conserva. Guarde la conciliación para registrar el cambio."))return
     try{aplicar(regularizar(r,p.id,despues,motivo,perfil));justificar("");avisar("")}catch(e){avisar(String(e))}
   }}>Aplicar regularización</button>
   {error&&<p role="alert">{error}</p>}
 </details>
}
