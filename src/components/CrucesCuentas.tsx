import {useEffect,useMemo,useState} from "react"
import {Link} from "react-router-dom"
import * as XLSX from "xlsx"
import {useAuth} from "../firebase/AuthContext"
import {decidir,revertirDecision,observarCruces,observarEventos,type Accion} from "../firebase/entreCuentas"
import {estadisticas,banco,consultarValor,detectar,inventario,preferencias,type Cruce,type Decision,type FilaCuenta} from "../engine/entreCuentas"
import {fmtCOP as cop} from "../utils/normalizacion"
import type {Gestion} from "../firebase/seguimiento"

const pendientes=(c:Cruce)=>c.estado==="Pendiente"||c.estado==="Revisar después"
const lados=(c:Cruce,b:boolean)=>c.xs.filter(x=>banco(x)===b)
const nombre=(c:Cruce,b:boolean)=>lados(c,b).map(x=>x.nombre+" · "+x.tipo).join(" + ")
const dias=(c:Cruce)=>Number.isFinite(c.dias)?c.dias:"Sin fecha"
const niveles=["Muy alta","Alta","Media","Baja"]
export function usarCruces(filas:FilaCuenta[],mapa:Map<string,Gestion[]>,uid:string,activo:boolean){
 const [decisiones,set]=useState<Decision[]>([]),[error,fallo]=useState(""),[listo,cargar]=useState(false)
 const [seleccion,ver]=useState("")
 const op=useMemo(()=>preferencias(uid),[uid,activo])
 useEffect(()=>{
   if(!activo)return
   cargar(false);fallo("")
   return observarCruces(d=>{set(d);cargar(true)},e=>fallo(e.message))
 },[activo,uid])
 const items=useMemo(()=>activo?inventario(filas,mapa):[],[filas,mapa,activo])
 const {lista,limitado}=useMemo(()=>detectar(items,op,decisiones),[items,op,decisiones])
 const porClave=useMemo(()=>{
   const indice=new Map<string,Cruce[]>()
   for(const c of lista)if(c.estado!=="Descartada"&&c.estado!=="Solucionada")for(const x of c.xs){
     if(!indice.has(x.k))indice.set(x.k,[])
     indice.get(x.k)!.push(c)
   }
   return indice
 },[lista])
 function abrir(k:string){
   ver(k)
   requestAnimationFrame(()=>document.getElementById("detalle-cruce")?.scrollIntoView({block:"start"}))
 }
 return {lista,limitado,items,filas,op,porClave,seleccion,abrir,ver,error,listo,decisiones}
}
type Modelo=ReturnType<typeof usarCruces>
export function Insignia({m,k}:{m:Modelo,k:string}){
 const matches=m.porClave.get(k)
 if(!matches?.length)return null
 const x=matches[0].xs.find(x=>x.k===k)!
 const otra=matches[0].xs.find(y=>y.cuenta!==x.cuenta)!
 return <div><button className="pista-cruce" onClick={()=>m.abrir(matches[0].clave)}>{matches[0].estado==="Confirmada"?"Confirmada":"Ver coincidencia"} · {otra.nombre}{matches.length>1?" (+"+(matches.length-1)+")":""}</button></div>
}
export function hojaCruces(wb:XLSX.WorkBook,lista:Cruce[]){
 const datos=lista.flatMap((c,i)=>c.xs.map((x,j)=>({
 Grupo:i+1,Estado:c.estado,Confianza:c.nivel,Motivo:c.evidencia,Días:dias(c),Cuenta:x.nombre,Banco:x.banco,Periodo:x.periodo,
 Tipo:x.tipo,Fecha:x.fecha,Detalle:x.texto,Referencia:x.ref,Importe:x.valor/100,Diferencia:j?"":c.delta/100,
 "Confirmado pendiente (una vez)":j||c.estado!=="Confirmada"?"":c.valor/100,
 Responsable:x.g?.responsable,Acción:x.g?.nota,Solución:x.g?.solucion,Usuario:c.d?.autor,Decisión:c.d?.accion,Registro:c.d?.fecha
 })))
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(datos),"Cruces entre cuentas")
}
function Detalle({c,m}:{c:Cruce,m:Modelo}){
 const u=useAuth().perfil!
 const hoy=new Date().toLocaleDateString("sv-SE",{timeZone:"America/Bogota"})
 const [fecha,elegir]=useState(hoy),[ocupada,bloquear]=useState(false),[mensaje,avisar]=useState("")
 const datosIniciales={responsable:u.nombre,nota:"",plazo:"",solucion:""}
 const [datos,editar]=useState(datosIniciales)
 async function aplicar(accion:Accion){
   const aviso=accion==="Resolver"?"¿Ya se corrigió la imputación? Las partidas pendientes saldrán del seguimiento con fecha "+fecha+".":accion==="Revertida"?"¿Revertir la decisión? Las gestiones y sus soluciones se conservan.":accion==="Confirmada"?"¿Vincular estas partidas? No se alterarán saldos ni conciliaciones.":accion==="Descartada"?"¿Descartar esta combinación para todos los usuarios?":""
   if(aviso&&!confirm(aviso))return
   bloquear(true);avisar("")
   try{
     await decidir(c,u,accion,{...datos,solucion:fecha})
     avisar(accion==="Resolver"?"Solución registrada.":accion==="Gestionar"?"Gestión registrada.":"Decisión registrada.")
     editar(datosIniciales)
   }catch(e){avisar(String(e))}finally{bloquear(false)}
 }
 return <div className="detalle-relacion" id="detalle-cruce" style={{scrollMarginTop:90}}>
 <div className="acciones-seg"><strong>{c.estado} · {c.nivel} · {c.evidencia}</strong><button onClick={()=>m.ver("")}>Cerrar detalle</button></div>
 <div className="lados-relacion">{[true,false].map(b=><div key={String(b)}>
 <strong>{b?"Banco":"Libro"} · {cop((b?c.valor:c.valor-c.delta)/100)}</strong>
 {lados(c,b).map(x=><article key={x.k}><b>{x.nombre} · {x.tipo}</b>
 <div>{x.periodo} · {x.fecha||"Sin fecha"} · $ {cop(x.valor/100)}</div>
 <div>{x.texto} {x.ref&&" · Ref. "+x.ref}</div>
 {x.g&&<div>{x.g.responsable} · {x.g.nota} · {x.g.solucion?"Solucionada "+x.g.solucion:x.g.plazo||"Sin plazo"}</div>}</article>)}</div>)}</div>
 <p>Posible {c.xs[0].tipo.startsWith("P")?"pago":"consignación"} en otra cuenta · Días de diferencia {dias(c)} · Banco menos libro $ {cop(c.delta/100)}</p>
 {c.d&&<p>Última decisión de {c.d.autor} · {new Date(c.d.fecha).toLocaleString("es-CO")}</p>}
 <fieldset disabled={ocupada||!m.listo||!!m.error}>
 {pendientes(c)&&<div className="acciones-seg">
 <button disabled={c.xs.some(x=>!!x.g?.solucion)} onClick={()=>aplicar("Confirmada")}>Confirmar relación</button>
 <button onClick={()=>aplicar("Descartada")}>Descartar</button>
 <button onClick={()=>aplicar("Revisar después")}>Revisar después</button></div>}
 {c.estado==="Confirmada"&&<>
 <form className="acciones-seg" onSubmit={e=>{e.preventDefault();aplicar("Gestionar")}}>
 <label>Responsable<input required value={datos.responsable} onChange={e=>editar({...datos,responsable:e.target.value})}/></label>
 <label>Acción<input required value={datos.nota} onChange={e=>editar({...datos,nota:e.target.value})}/></label>
 <label>Fecha de compromiso<input type="date" value={datos.plazo} onChange={e=>editar({...datos,plazo:e.target.value})}/></label>
 <button>Registrar gestión conjunta</button></form>
 <div className="acciones-seg"><label>Fecha de solución<input type="date" max={hoy} value={fecha} onChange={e=>elegir(e.target.value)}/></label>
 <button disabled={!fecha||fecha>hoy} onClick={()=>aplicar("Resolver")}>Resolver pendientes</button></div></>}
 {u.rol==="administrador"&&c.d&&c.d.estado!=="Revertida"&&<button onClick={()=>aplicar("Revertida")}>Revertir decisión</button>}
 </fieldset><p role="status">{mensaje}</p></div>
}

function Buscador({m}:{m:Modelo}){
 const [valor,buscar]=useState("")
 const n=Number(valor.includes(",")||/^\d{1,3}(\.\d{3})+$/.test(valor)?valor.split(".").join("").replace(",","."):valor)
 const datos=useMemo(()=>n>0?consultarValor(m.filas,m.items,Math.round(n*100)):[],[n,m.items,m.filas])
 return <details><summary>Buscar un valor en bancos y libros</summary>
 <p>Último mes disponible por cuenta hasta el corte. Los cruces antiguos pueden carecer de desglose. Los movimientos conciliados son solo de consulta.</p>
 <label>Importe exacto <input inputMode="decimal" placeholder="8.925.000,00" value={valor} onChange={e=>buscar(e.target.value.trim())}/></label>
 {valor&&(n>0?<><strong> $ {cop(n)} · {datos.length} registros</strong>
 <div className="tabla-seg"><table><thead><tr><th>Cuenta</th><th>Mes</th><th>Origen</th><th>Fecha</th><th>Concepto</th><th>Estado</th></tr></thead><tbody>
 {datos.map((x,i)=><tr key={i}>{Object.values(x).map((v,j)=><td key={j}>{v||"—"}</td>)}</tr>)}</tbody></table></div></>:<p>Indica un valor mayor a cero.</p>)}</details>
}

function Historial({m}:{m:Modelo}){
 const [eventos,guardar]=useState<Decision[]>([]),[error,avisar]=useState("")
 useEffect(()=>observarEventos(guardar,e=>avisar(e.message)),[])
 const perfil=useAuth().perfil!
 const revertirFuera=(d:Decision)=>revertirDecision(d,perfil)
 const admin=perfil.rol==="administrador"
 const fuera=m.decisiones.filter(d=>d.estado==="Confirmada"&&!m.lista.some(c=>c.clave===d.clave))
 return <div className="tabla-seg">{error&&<p role="alert">{error}</p>}
 {admin&&fuera.map(d=><p key={d.clave}>Relación fuera del corte · {d.detalle} <button onClick={async()=>{
   if(!confirm("¿Revertir esta relación en todos los períodos? Se conservan las gestiones."))return
   try{await revertirFuera(d)}catch(e){avisar(String(e))}
 }}>Revertir relación</button></p>)}
 <table><thead><tr><th>Fecha</th><th>Usuario</th><th>Acción</th><th>Cuentas y valores</th></tr></thead>
 <tbody>{eventos.map((e,i)=><tr key={i}><td>{new Date(e.fecha).toLocaleString("es-CO")}</td><td>{e.autor}</td><td>{e.accion}</td><td>{e.detalle}</td></tr>)}</tbody></table></div>
}
export function PanelCruces({m,p}:{m:Modelo,p:string}){
 const [filtro,cambiar]=useState("Pendientes"),[q,buscar]=useState(""),[n,limite]=useState(30),[hist,mostrar]=useState(false)
 const {lista,limitado}=m
 const actual=lista.find(c=>c.clave===m.seleccion)
 const {confirmado,potencial,ranking}=estadisticas(lista)
 function coincide(c:Cruce,f:string){
   if(f==="Pendientes")return pendientes(c)
   if(f==="Detectadas")return c.estado!=="Descartada"
   if(niveles.includes(f))return pendientes(c)&&c.nivel===f
   return c.estado===f
 }
 const vistas=lista.filter(c=>coincide(c,filtro)&&c.xs.some(x=>[x.nombre,x.banco,x.tipo,x.texto,x.ref].join(" ").toLowerCase().includes(q.trim().toLowerCase())))
 function filtroDe(f:string){cambiar(f);limite(30);m.ver("")}
 function excel(){
   const wb=XLSX.utils.book_new()
   hojaCruces(wb,lista)
   XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(ranking.map(r=>({Cuenta:r.nombre,"Partidas por revisar o corregir":r.n}))),"Cuentas")
   XLSX.writeFile(wb,"Cruces-entre-cuentas-"+p+".xlsx")
 }
 return <section id="panel-cruces">
 <div className="cabeceraGestion"><div><div className="dashboard-eyebrow">CONTROL DE IMPUTACIONES · {p}</div><h2>Cruces entre cuentas</h2></div>
 <div className="acciones-seg"><Link to="/configuracion">Configuración</Link><button disabled={!lista.length} onClick={excel}>Excel de cruces</button></div></div>
 <p>Última conciliación disponible por cuenta. Confirmar vincula las partidas sin modificar saldos. Resuelve únicamente después de corregir la imputación.</p>
 {!m.op.activo&&<p>Detección automática desactivada. Se muestran las decisiones registradas.</p>}
 {m.error?<p role="alert">No se pudieron consultar las decisiones. {m.error}</p>:!m.listo&&<p>Consultando decisiones…</p>}
 {limitado&&<p role="alert">Resultado parcial por volumen. Reduce los días o el máximo por suma en Configuración.</p>}
 <div className="resumen-seg">{["Detectadas","Pendientes","Confirmada","Revisar después","Descartada","Solucionada"].map((f,i)=>
 <button key={f} aria-pressed={f===filtro} onClick={()=>filtroDe(f)}><strong>{lista.filter(c=>coincide(c,f)).length}</strong>{["Detectadas","Por revisar","Confirmadas","Para después","Descartadas","Solucionadas"][i]}</button>)}</div>
 <div className="lados-relacion"><div>Potencial por revisar <b>$ {cop(potencial/100)}</b></div><div>Confirmado por corregir <b>$ {cop(confirmado/100)}</b></div></div>
 <small>Importes del banco. La estimación prioriza mayor confianza sin repetir partidas. Por revisar incluye las aplazadas.</small>
 <details><summary>Cuentas con más partidas por revisar o corregir</summary>{ranking.map(x=><p key={x.nombre}>{x.nombre} · {x.n}</p>)}</details>
 <Buscador m={m}/>
 <details onToggle={e=>mostrar(e.currentTarget.open)}><summary>Historial de decisiones · todos los períodos</summary>{hist&&<Historial m={m}/>}</details>
 {actual&&<Detalle key={actual.clave} c={actual} m={m}/>}
 <div className="acciones-seg"><input type="search" value={q} placeholder="Cuenta, tipo o descripción" aria-label="Filtrar coincidencias" onChange={e=>{buscar(e.target.value);limite(30)}}/>
 <span>Por revisar según confianza</span>{niveles.map(f=><button key={f} aria-pressed={filtro===f} onClick={()=>filtroDe(f)}>{f} ({lista.filter(c=>coincide(c,f)).length})</button>)}</div>
 <strong>{filtro} · {vistas.length}</strong>
 {vistas.length>0&&<div className="tabla-seg"><table><thead><tr><th>Banco</th><th>Libro</th><th>Valor banco</th><th>Días</th><th>Confianza</th><th>Estado</th><th>Revisión</th></tr></thead><tbody>
 {vistas.slice(0,n).map(c=><tr key={c.clave}><td>{nombre(c,true)}</td><td>{nombre(c,false)}</td><td>{cop(c.valor/100)}</td><td>{dias(c)}</td><td><span className={"nivel-rel n"+niveles.indexOf(c.nivel)}>{c.nivel}</span></td><td>{c.estado}</td><td><button onClick={()=>m.abrir(c.clave)}>Ver detalle</button></td></tr>)}</tbody></table></div>}
 {n<vistas.length&&<button onClick={()=>limite(n+30)}>Mostrar más</button>}
 </section>
}
