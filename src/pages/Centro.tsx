import {usarCruces,PanelCruces,Insignia,hojaCruces} from "../components/CrucesCuentas"
import {clavePartida} from "../engine/entreCuentas"
import {Registro,InformeGestiones} from "../components/InformeGestiones"
import {estadoGestion} from "../engine/antiguedad"
import {resolverGestiones,gestiones,registrarGestiones,listarBorradores,quitarBorrador,type Gestion,type Borrador} from "../firebase/seguimiento"
import {useSearchParams} from "react-router-dom"
import {useState,useEffect} from "react"
import {Link} from "react-router-dom"
import * as XLSX from "xlsx"
import {registrarTrazabilidad,listarCuentas,obtenerUltimaConciliacion,periodoAnterior,papelera,historicoDeCuenta} from "../firebase/datos"
import {useAuth} from "../firebase/AuthContext"
import {gestionVencida,gestionVigente,cuentasGestionadas,agruparCuentas,pendientesGestion,ultimoPeriodo} from "../engine/antiguedad"
import {PreviaGestion} from "../components/PreviaGestion"
import {Fragment} from "react"
import {fmtCOP as cop} from "../utils/normalizacion"
import type {Cuenta,ResultadoConciliacion as R} from "../types/domain"
import {Lote} from "./Lote"
type Fila={c:Cuenta,ultima:R|null,r:R|null,h:{periodo:string,estado?:string}[]}
const hoy=new Date()
const inicial=new Date(hoy.getFullYear(),hoy.getMonth()-1,15).toISOString().slice(0,7)
const url=(id:string,p:string)=>"/cuentas/"+id+"?anio="+p.slice(0,4)+"&mes="+p.slice(5)
const suma=(ns:number[])=>ns.reduce((a,b)=>a+b,0)
const leer=(k:string)=>JSON.parse(localStorage.getItem(k)||"[]")
const fechaHoy=()=>new Date().toLocaleDateString("sv-SE",{timeZone:"America/Bogota"})
function FormularioGestion({claves,periodo,ciclo,ultimo,fin}:{claves:string[],periodo:string,ciclo?:string,ultimo?:Gestion,fin?:(cantidad:number)=>void}){
 const {perfil}=useAuth()
 const [ocupado,guardar]=useState(false)
 const [aviso,informar]=useState("")
 return <form className={fin?"gestion-conjunta":""} onSubmit={async e=>{
   e.preventDefault()
   if(ocupado||!perfil||!claves.length)return
   const form=e.currentTarget
   const g=Object.fromEntries(new FormData(form)) as Record<string,string>
   if(fin&&!confirm("¿Registrar esta gestión en "+claves.length+" partidas de "+periodo+"?"+(g.solucion?" Se ocultarán como solucionadas.":"")+" Se conservará el historial anterior."))return
   guardar(true);informar("")
   try{
     const cantidad=await registrarGestiones(claves,{periodo,ciclo:ciclo??"inicial",responsable:g.responsable.trim(),nota:g.nota.trim(),plazo:g.plazo,solucion:g.solucion,uid:perfil.uid,autor:perfil.nombre,fechaGestion:fechaHoy(),fecha:new Date().toLocaleString("es-CO")})
     form.reset();informar("Gestión registrada.");fin?.(cantidad)
   }catch(e){informar("No se pudo registrar la gestión. "+String(e))}finally{guardar(false)}
 }}>
 <label>Responsable<input name="responsable" required defaultValue={ultimo?.responsable}/></label>
 <label>Acción<input name="nota" required/></label>
 <label>Fecha de compromiso<input type="date" name="plazo" defaultValue={ultimo?.plazo}/></label>
 <label>Fecha de solución<input type="date" max={fechaHoy()} name="solucion"/></label>
 <button disabled={ocupado||!claves.length}>{ocupado?"Registrando…":fin?"Aplicar a "+claves.length+" partida(s)":"Registrar gestión"}</button>
 {aviso&&<span role="status">{aviso}</span>}</form>
}
function ResolverSeleccion({lista,total,fin}:{lista:Gestion[],total:number,fin:(cantidad:number)=>void}){
 const {perfil}=useAuth()
 const [fecha,elegir]=useState(fechaHoy)
 const [ocupado,bloquear]=useState(false)
 const [error,avisar]=useState("")
 if(!lista.length)return <p>Registra una gestión antes de resolver estas partidas.</p>
 return <div className="acciones-seg" style={{width:"100%"}}>
 <label>Fecha de solución común<input type="date" value={fecha} disabled={ocupado} max={fechaHoy()} onChange={e=>elegir(e.target.value)}/></label>
 <button type="button" disabled={ocupado||!fecha||fecha>fechaHoy()} onClick={async()=>{
   if(!perfil||!confirm("¿Resolver "+lista.length+" gestión(es) con fecha "+fecha+"? Saldrán de pendientes."))return
   bloquear(true);avisar("")
   try{fin(await resolverGestiones(lista,perfil,fecha))}
   catch(e){avisar("No se pudo resolver el grupo. "+String(e))}
   finally{bloquear(false)}
 }}>{ocupado?"Resolviendo…":"Resolver ("+lista.length+")"}</button>
 {total>lista.length&&<p>{total-lista.length} sin gestión. Seguirán pendientes.</p>}
 {error&&<p role="alert">{error}</p>}
 </div>
}

function Seguimiento({k,lista,periodo,ciclo}:{k:string,lista:Gestion[],periodo:string,ciclo?:string}){
 const ultimo=gestionVigente(lista,periodo,ciclo)
 return <details><summary>{ultimo?.responsable||"Gestionar"}{ultimo?.fechaParcial&&" · Parcial"} {ultimo?.plazo&&" · "+ultimo.plazo}</summary>
 <FormularioGestion claves={[k]} periodo={periodo} ciclo={ciclo} ultimo={ultimo}/>
 {lista.map((g,i)=><Registro key={g.id??i} g={g} vigente={ultimo===g}/>)}</details>
}
export function Centro(){
 const {perfil}=useAuth(),uid=perfil!.uid
 const [params,setParams]=useSearchParams()
 const [p,periodo]=useState(()=>/^\d{4}-(0[1-9]|1[0-2])$/.test(params.get("periodo")||"")?params.get("periodo")!:inicial),[filas,set]=useState<Fila[]>([]),[error,err]=useState(""),[n,cambio]=useState(0)
 const tab=params.get("vista")||"Resumen"
 const ir=(vista:string)=>setParams({vista,periodo:p})
 const [mapa,verGestiones]=useState(new Map<string,Gestion[]>())
 const [borradores,verBorradores]=useState<Borrador[]>([])
 const [cargando,cargar]=useState(true)
 useEffect(()=>gestiones(verGestiones,e=>err("No se pudo cargar el seguimiento. "+e.message)),[])
 useEffect(()=>listarBorradores(uid,verBorradores,e=>err("No se pudieron cargar los borradores. "+e.message)),[uid])
 const [q,buscar]=useState(""),[pregunta,preguntar]=useState("")
 useEffect(()=>buscar(""),[tab])
 const [anual,mostrarAnual]=useState("")
 const [pap,recuperar]=useState<Awaited<ReturnType<typeof papelera>>>([])
 const [limites,ajustar]=useState<number[]>(()=>leer("rangos:"+uid).length?leer("rangos:"+uid):[30,60,90])
 const [abierta,abrir]=useState("")
 const [marcadas,marcar]=useState(new Set<string>())
 const [soloVencidas,verVencidas]=useState(false)
 const [mensaje,avisar]=useState("")
 const [dia,actualizarDia]=useState(fechaHoy)
 useEffect(()=>{const timer=setInterval(()=>actualizarDia(fechaHoy()),60000);return ()=>clearInterval(timer)},[])
 useEffect(()=>{marcar(new Set());avisar("")},[abierta,tab,p,soloVencidas,q,n])
 useEffect(()=>verVencidas(false),[tab,p])
 const [previa,imprimir]=useState<{c:Cuenta,r:R}|null>(null)
 useEffect(()=>{abrir("");imprimir(null)},[tab,p,n])
 const refrescar=()=>cambio(x=>x+1)
 useEffect(()=>{
 let ok=true;err("");set([]);cargar(true)
 if(!p)return
 ;(async()=>{
 const cuentas=(await listarCuentas()).filter(c=>!c.periodoInicio||c.periodoInicio<=p)
 const rows:Fila[]=[]
 for(let i=0;i<cuentas.length;i+=8){
 if(!ok)return
 rows.push(...await Promise.all(cuentas.slice(i,i+8).map(async c=>{
 const [r,h]=await Promise.all([obtenerUltimaConciliacion(c.id,p),historicoDeCuenta(c.id)])
 const mes=ultimoPeriodo(h,p)
 const ultima=r??(mes&&mes!==p?await obtenerUltimaConciliacion(c.id,mes):null)
 return {c,r,h,ultima}
 })))
 }
 if(ok){set(rows);cargar(false)}
 })().catch(e=>ok&&(cargar(false),err(String(e))))
 return ()=>{ok=false}
 },[p,n])
 useEffect(()=>{if(tab==="Papelera"&&perfil?.rol==="administrador")papelera().then(recuperar).catch(e=>err(String(e)))},[tab,n])
 const cruces=usarCruces(filas,mapa,uid,["Partidas","Alertas"].includes(tab)&&!cargando)
 const todas=filas.flatMap(({c,ultima})=>!ultima?[]:pendientesGestion(ultima).map(a=>{
 const dias=a.fecha&&/^\d{4}-\d\d-\d\d$/.test(a.fecha)?Math.floor((Date.now()-Date.parse(a.fecha+"T00:00:00"))/86400000):NaN
 const k=clavePartida(c.id,a)
 const g=gestionVigente(mapa.get(k)??[],ultima.periodo,ultima.ciclo)
 const nivel=isNaN(dias)||dias<0?"Sin fecha válida":dias>limites[2]?"Crítica":dias>limites[1]?"Prioritaria":dias>limites[0]?"Seguimiento":"Reciente"
 return {c,r:ultima,a,dias,k,nivel,g,vencida:gestionVencida(g,dia)}
 }))
 const partidas=todas.filter(x=>!x.g?.solucion).sort((a,b)=>(b.dias||0)-(a.dias||0))
 const cerradas=filas.filter(x=>x.r?.estado==="CONCILIADA").length
 const alertas=filas.filter(x=>!x.r||x.r.estado!=="CONCILIADA"||x.r.etapa==="Devuelta"||x.r.pendientesExtracto.length+x.r.pendientesLibro.length>0)
 const gestionadas=cuentasGestionadas(partidas)
 const criticas=partidas.filter(x=>x.nivel==="Crítica"||x.vencida)
 const consulta=q.toLowerCase().trim()
 const vencidas=criticas.filter(x=>x.vencida)
 const grupos=agruparCuentas((tab==="Alertas"?(soloVencidas?vencidas:criticas):partidas).filter(x=>[x.c.banco,x.c.numeroCuenta,x.c.enlace,x.a.tipo,x.a.descripcion,x.nivel,x.g?.responsable].join(" ").toLowerCase().includes(consulta)),limites)
 const intereses=suma(filas.map(x=>x.r?.interesesMes??x.r?.intereses??0))
 const auto=suma(filas.map(x=>x.r?.cruzados.length||0)),manual=suma(filas.map(x=>x.r?.crucesManuales?.length||0))
 const resumen=filas.map(({c,r})=>({Cuenta:c.enlace,Banco:c.banco,Periodo:p,Estado:r?.estado||"Sin conciliar",Etapa:r?.etapa||"—",Responsable:r?.responsable||"—",Saldo:r?.saldoExtracto,Libro:r?.saldoLibro,Diferencia:r?.saldoPendiente,Intereses:r?.interesesMes??r?.intereses}))
 const exportar=()=>{
 const wb=XLSX.utils.book_new()
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(resumen),"Cuentas")
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(partidas.map(({c,r,a,dias,nivel,g})=>({Banco:c.banco,Cuenta:c.enlace,Periodo:r.periodo,Fecha:a.fecha,Tipo:a.tipo,Concepto:a.descripcion,Valor:a.valorAbsoluto,Días:isNaN(dias)?"":dias,Nivel:nivel,Responsable:g?.responsable,Acción:g?.nota,Compromiso:g?.plazo,Parcial:g?.fechaParcial,Autor:g?.autor,Registro:g?.fecha}))),"Partidas")
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(todas.map(({c,r,a,g,vencida})=>({
 Cuenta:c.enlace,Periodo:r.periodo,Tipo:a.tipo,Descripción:a.descripcion,Valor:a.valorAbsoluto,Estado:estadoGestion(g,dia),Vencida:vencida?"Sí":"No",Responsable:g?.responsable,Acción:g?.nota,Compromiso:g?.plazo,Parcial:g?.fechaParcial,Solución:g?.solucion
 }))),"Gestiones")
 if(cruces.listo&&cruces.lista.length)hojaCruces(wb,cruces.lista)
 XLSX.writeFile(wb,"Informe-"+p+".xlsx")
 }
 const meses=[p];while(meses.length<6)meses.unshift(periodoAnterior(meses[0]))
 const preguntaMin=pregunta.toLowerCase()
 const numero=preguntaMin.match(/\d[\d., ]*/)?.[0].replace(/\D/g,"")
 const consultas=numero?filas.filter(({c,r})=>c.numeroCuenta?.replace(/\D/g,"").includes(numero)||c.enlace.includes(numero)||Math.abs(r?.saldoPendiente??0)===Number(numero)):alertas
 useEffect(()=>{
 let activo=true
 mostrarAnual("")
 if(tab==="Asistente"&&/anual|año/.test(preguntaMin)&&/rendim|inter[eé]s/.test(preguntaMin)){
 mostrarAnual("Calculando…")
 ;(async()=>{
 let total=0, registros=0
 for(const {c,h} of filas)for(const item of h){
 if(!activo)return
 if(item.periodo.startsWith(p.slice(0,4)+"-")){
 const version=await obtenerUltimaConciliacion(c.id,item.periodo)
 if(version){total+=version.interesesMes??version.intereses;registros++}
 }
 }
 if(activo)mostrarAnual("Rendimientos de "+p.slice(0,4)+" · "+cop(total)+" en "+registros+" registros de las cuentas incluidas.")
 })().catch(e=>activo&&mostrarAnual(String(e)))
 }
 return ()=>{activo=false}
 },[tab,filas,p,/anual|año/.test(preguntaMin),/rendim|inter[eé]s/.test(preguntaMin)])
 const nav=["Resumen","Partidas","Alertas","Carga masiva","Borradores","Asistente",...(perfil?.rol==="administrador"?["Papelera"]:[])]
 return <div className="centro">
 <div className="cabeceraGestion"><div><div className="dashboard-eyebrow">SEGUIMIENTO MENSUAL</div><h1>Gestión de conciliaciones</h1></div><div>
 <input type="month" value={p} onChange={e=>{if(e.target.value){periodo(e.target.value);setParams({vista:tab,periodo:e.target.value},{replace:true})}}}/> <button onClick={exportar} disabled={!filas.length}>Descargar informe Excel</button>
 </div></div>
 {cargando&&<p role="status">Consultando el período…</p>}
 <nav aria-label="Secciones de gestión">{nav.map(t=><button key={t} aria-pressed={t===tab} onClick={()=>{ir(t);buscar("")}}>{t}{t==="Alertas"?" ("+(criticas.length+alertas.length)+")":""}</button>)}</nav>
 {error&&<p role="alert">{error}</p>}
 {tab==="Resumen"&&!cargando&&<>
 <div className="indicadores">
 {[[filas.length,"Cuentas",""],[cerradas,"Conciliadas","CONCILIADA"],[filas.length-cerradas,"Por conciliar","pendiente"],[filas.length?Math.round(cerradas*100/filas.length)+"%":"—","Cumplimiento",""],[cop(intereses),"Rendimientos",""],[auto+manual?Math.round(100*auto/(auto+manual))+"%":"—","Cruces automáticos",""],[cop(suma(partidas.map(x=>x.a.valorAbsoluto))),"Partidas · valor bruto","Partidas"],[criticas.length,"Críticas o vencidas","Alertas"]].map(([valor,t,f])=><button key={t} onClick={()=>{if(f==="Partidas"||f==="Alertas")ir(f);buscar(f==="Partidas"||f==="Alertas"?"":String(f))}}><b>{valor}</b>{t}</button>)}
 </div>
 <div className="indicadores"><section><h3>Conciliadas por mes</h3>{meses.map(m=>{const total=filas.filter(x=>x.h.some(h=>h.periodo===m&&h.estado==="CONCILIADA")).length;return <div key={m}>{m} <progress max={filas.length||1} value={total}/> {total}</div>})}</section>
 <section><h3>Saldo por banco</h3>{[...new Set(filas.map(x=>x.c.banco))].map(b=><p key={b}>{b} · {cop(suma(filas.filter(x=>x.c.banco===b).map(x=>x.r?.saldoExtracto||0)))}</p>)}</section>
 <section><h3>Conciliadas por responsable</h3>{[...new Set(resumen.map(x=>x.Responsable))].map(b=>{const a=resumen.filter(x=>x.Responsable===b);return <p key={b}>{b} · {a.filter(x=>x.Estado==="CONCILIADA").length} / {a.length}</p>})}</section></div>
 <input placeholder="Cuenta, banco, etapa o responsable" value={q} onChange={e=>buscar(e.target.value)}/>
 <table><thead><tr><th>Cuenta</th><th>Estado</th><th>Etapa</th><th>Responsable</th><th>Diferencia</th></tr></thead><tbody>
 {resumen.map((x,i)=>(q==="pendiente"?x.Estado!=="CONCILIADA":JSON.stringify(x).toLowerCase().includes(q.toLowerCase()))&&<tr key={i}><td><Link to={url(filas[i].c.id,p)}>{x.Cuenta}</Link></td><td>{x.Estado}</td><td>{x.Etapa}</td><td>{x.Responsable}</td><td>{x.Diferencia!=null?cop(x.Diferencia):"—"}</td></tr>)}</tbody></table></>}
 {["Partidas","Alertas"].includes(tab)&&!cargando&&<PanelCruces key={p+tab} m={cruces} p={p}/>}
 {tab==="Alertas"&&!cargando&&<InformeGestiones filas={todas} mapa={mapa} dia={dia} aviso={Number(localStorage.getItem("aviso:"+uid)??7)}/>}
 {tab==="Alertas"&&!soloVencidas&&<><h2>Requieren atención</h2>{alertas.map(({c,r})=><p key={c.id}><Link to={url(c.id,p)}>{c.enlace}</Link> · {r?.estado||"Sin registro"} · {r?.etapa}</p>)}</>}
 {["Partidas","Alertas"].includes(tab)&&<>
 <h2>Antigüedad al día de hoy</h2>
 {tab==="Alertas"&&<button className="filtro-vencidas" aria-pressed={soloVencidas} onClick={()=>{verVencidas(!soloVencidas);abrir("")}}>{soloVencidas?"Ver todas las alertas":"Solo vencidas"} ({vencidas.length})</button>}
 {mensaje&&<p role="status">{mensaje}</p>}
 <button onClick={()=>{const a=prompt("Límites de días separados por coma",limites.join(","))?.split(",").map(Number);if(a&&a.length===3&&a.every((v,i)=>Number.isInteger(v)&&v>(a[i-1]||0))){ajustar(a);localStorage.setItem("rangos:"+uid,JSON.stringify(a))}}}>Rangos · {limites.join(" / ")} días</button>
 <input aria-label="Buscar en pendientes" placeholder="Banco, cuenta, tipo o concepto" value={q} onChange={e=>{buscar(e.target.value);abrir("")}}/>
 <p>Última conciliación guardada por cuenta hasta {p}. El visto verde indica que todas las partidas tienen gestión. Las solucionadas se ocultan hasta la siguiente conciliación. Los rendimientos se consultan por separado. Selecciona una cuenta para revisar sus partidas.</p>
 {!cargando&&!error&&!grupos.length&&<p role="status">{consulta?"Sin coincidencias.":"No hay partidas pendientes en esta vista."}</p>}
 {grupos.length>0&&<div className="tabla-antiguedad"><table>
 <thead><tr><th>Banco / cuenta</th><th>Último mes</th><th>0–{limites[0]} días</th><th>{limites[0]+1}–{limites[1]}</th><th>{limites[1]+1}–{limites[2]}</th><th>Más de {limites[2]}</th><th>Sin fecha</th><th>Partidas</th><th>Valor bruto</th></tr></thead>
 <tbody>{grupos.map(({c,detalle,rangos,total},i)=>{
 const r=detalle[0].r
 const ver=abierta===c.id
 const atrasos=detalle.filter(x=>x.vencida).length
 const seleccion=ver?detalle.filter(x=>marcadas.has(x.k)):[]
 const elegidas=seleccion.map(x=>x.k)
 const resolubles=seleccion.flatMap(x=>x.g?[x.g]:[])
 return <Fragment key={c.id}>
 {(i===0||grupos[i-1].c.banco!==c.banco)&&<tr className="nombre-banco"><th colSpan={9}>{c.banco}</th></tr>}
 <tr className={"cuenta-antigua"+(gestionadas.has(c.id)?" gestionada":"")} onClick={()=>abrir(ver?"":c.id)}>
 <td><button type="button" aria-expanded={ver}>{ver?"▾":"▸"} {c.enlace}</button>{gestionadas.has(c.id)&&<span className="sello-gestion">✓ Gestionada</span>}{atrasos>0&&<span className="gestion-vencida">{atrasos} vencida(s)</span>}</td>
 <td>{r.periodo}</td>{rangos.map((n,j)=><td key={j} className={j===3&&n?"rango-critico":""}>{n||"—"}</td>)}
 <td><strong>{detalle.length}</strong></td><td>{cop(total/100)}</td></tr>
 {ver&&<tr><td colSpan={9}>
 <div className="detalle-antiguedad">
 <div className="acciones-antiguedad"><strong>{c.banco} · {c.numeroCuenta||c.enlace}</strong>
 <button onClick={()=>imprimir({c,r})}>Vista previa de la conciliación · {r.periodo}</button>
 <Link to={url(c.id,r.periodo)}>Abrir conciliación</Link></div>
 <div className="grupo-gestion">
 <label><input type="checkbox" checked={elegidas.length===detalle.length} ref={el=>{if(el)el.indeterminate=elegidas.length>0&&elegidas.length<detalle.length}} onChange={e=>marcar(new Set(e.target.checked?detalle.map(x=>x.k):[]))}/> Seleccionar todas las visibles</label>
 <strong>{elegidas.length} de {detalle.length} seleccionadas</strong>
 {elegidas.length>0&&<><button onClick={()=>marcar(new Set())}>Limpiar selección</button>
 <ResolverSeleccion lista={resolubles} total={elegidas.length} fin={cantidad=>{
   marcar(prev=>{const copia=new Set(prev);for(const g of resolubles)copia.delete(g.k);return copia})
   avisar("Gestiones resueltas en "+c.enlace+" · "+cantidad)
 }}/>
 <details style={{width:"100%"}} open={!resolubles.length}><summary>Registrar una nueva gestión conjunta</summary>
 <p>Se agregará la misma gestión a las partidas marcadas. Deja la solución en blanco si siguen pendientes.</p>
 <FormularioGestion claves={elegidas} periodo={r.periodo} ciclo={r.ciclo} fin={cantidad=>{marcar(new Set());avisar("Gestión registrada en "+cantidad+" partida(s) de "+c.enlace)}}/></details></>}
 </div>
 <table><thead><tr><th>Elegir</th><th>Origen</th><th>Tipo</th><th>Concepto</th><th>Valor</th><th>Días</th><th>Prioridad</th><th>Gestión</th></tr></thead><tbody>
 {detalle.map(({a,k,dias,nivel,vencida})=><tr key={k} className={marcadas.has(k)?"marcada-gestion":""}><td><input type="checkbox" aria-label={"Seleccionar "+a.tipo+" "+a.descripcion+" "+cop(a.valorAbsoluto)} checked={marcadas.has(k)} onChange={()=>marcar(prev=>{const copia=new Set(prev);if(copia.has(k))copia.delete(k);else copia.add(k);return copia})}/></td><td>{a.fecha||"—"}</td><td>{a.tipo}</td><td>{a.descripcion}<Insignia m={cruces} k={k}/></td><td>{cop(a.valorAbsoluto)}</td><td>{isNaN(dias)||dias<0?"—":dias}</td><td>{nivel}{vencida&&<span className="gestion-vencida">Vencida</span>}</td><td><Seguimiento k={k} periodo={r.periodo} ciclo={r.ciclo} lista={mapa.get(k)||[]}/></td></tr>)}
 </tbody></table>
 <button onClick={()=>abrir("")}>Cerrar detalle</button>
 </div></td></tr>}
 </Fragment>
 })}</tbody></table></div>}
 {previa&&<PreviaGestion {...previa} cerrar={()=>imprimir(null)}/>}</>}
 {tab==="Carga masiva"&&<Lote key={p} cuentas={filas.map(x=>x.c)} p={p} uid={uid} refrescar={refrescar} cargando={cargando}/>}
 {tab==="Borradores"&&<section><h2>Mis borradores</h2><p>Solo tú puedes ver estos borradores. Recupera el trabajo desde la cuenta correspondiente.</p>{!borradores.length&&"Sin borradores"}{borradores.map(({revision,r,fecha,base})=><article className="filaBorrador" key={revision}><div><strong>{filas.find(x=>x.c.id===r.cuentaId)?.c.enlace||r.cuentaId} · {r.periodo}</strong><p>Versión base {base} · Diferencia {cop(r.saldoPendiente)} · {new Date(fecha).toLocaleString()}</p></div><Link to={url(r.cuentaId,r.periodo)}>Abrir cuenta</Link>
 <a href={"data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(r,null,2))} download={"borrador-"+r.cuentaId+"-"+r.periodo+".json"}>Descargar copia</a>
 <button onClick={async()=>{if(confirm("¿Descartar este borrador personal? Las versiones guardadas se conservan."))try{await quitarBorrador(uid,r.cuentaId,r.periodo,revision,r.ciclo)}catch(e){err(String(e))}}}>Descartar</button></article>)}</section>}
 {tab==="Papelera"&&perfil?.rol==="administrador"&&<><h2>Elementos archivados</h2>{!pap.length&&"Papelera vacía"}{pap.map((a,i)=><p key={i}>{a.nombre} <button onClick={async()=>{try{await a.restaurar();await registrarTrazabilidad({uid,accion:"restaurar",detalle:a.nombre}).catch(()=>alert("Se restauró el registro, pero no se pudo registrar el evento."));location.reload()}catch(e){err(String(e))}}}>Restaurar</button></p>)}</>}
 {tab==="Asistente"&&<><h2>Consultar el período</h2><input placeholder="Pregunte por diferencias, rendimientos, pendientes o partidas antiguas" value={pregunta} onChange={e=>preguntar(e.target.value)}/>
 <div className="preguntas">{["¿Qué cuentas faltan?","Partidas más antiguas","Rendimientos del año","Diferencias"].map(t=><button key={t} onClick={()=>preguntar(t)}>{t}</button>)}</div>
 {anual?<p>{anual}</p>:/rendim|inter[eé]s/.test(preguntaMin)?<p>Rendimientos de {p} · {cop(intereses)} según las versiones guardadas.</p>:/antig|partida/.test(preguntaMin)?partidas.slice(0,10).map(x=><p key={x.k}><Link to={url(x.c.id,p)}>{x.c.enlace}</Link> · {x.a.descripcion} · {x.a.fecha} · {cop(x.a.valorAbsoluto)}</p>):/difer|pend|falta|novedad/.test(preguntaMin)?!consultas.length?<p>Sin coincidencias para este período.</p>:consultas.map(({c,r})=><p key={c.id}><Link to={url(c.id,p)}>{c.enlace}</Link> · {r?"Banco "+cop(r.saldoExtracto)+" · Libro "+cop(r.saldoLibro)+" · Diferencia "+cop(r.saldoPendiente)+" · Posibles coincidencias por valor absoluto "+[...r.pendientesLibro,...r.pendientesExtracto].filter(m=>Math.abs(m.valor)===Math.abs(r.saldoPendiente)).map(m=>m.descripcion).join(", "):"Sin registro"}</p>):<p>Consultas por palabras clave. Puede descargar el informe del mes en Excel.</p>}</>}
 </div>
}
