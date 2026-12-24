import {useState} from "react"
import {useAuth} from "../firebase/AuthContext"
import {cambiarGestion,type Gestion} from "../firebase/seguimiento"
import {estadoGestion} from "../engine/antiguedad"
import {fmtCOP} from "../utils/normalizacion"

export function Registro({g,vigente}:{g:Gestion,vigente:boolean}){
 const perfil=useAuth().perfil!
 const hoy=new Date().toLocaleDateString("sv-SE",{timeZone:"America/Bogota"})
 const [fecha,elegir]=useState(hoy),[error,avisar]=useState(""),[ocupado,bloquear]=useState(false)
 async function aplicar(modo:"parcial"|"resolver"|"borrar"){
   if(modo==="borrar"&&!confirm("¿Borrar solo esta gestión? "+g.responsable+" · "+g.nota+" · "+g.fecha+". Si hay una anterior, volverá a estar vigente para ese período."))return
   bloquear(true);avisar("")
   try{await cambiarGestion(g,perfil,modo,fecha)}catch(e){avisar(String(e))}finally{bloquear(false)}
 }
 return <article className="registro-seg"><strong>{g.responsable} · {g.nota}</strong>
 <div>{g.periodo} · {g.autor} · {g.fecha} · Compromiso {g.plazo||"sin fecha"}</div>
 {g.fechaParcial&&<div>Solución parcial · {g.fechaParcial}</div>}
 {g.solucion&&<div>Solucionada · {g.solucion}</div>}
 <div className="acciones-seg">{vigente&&!g.solucion&&<>
 <label>Fecha de solución<input type="date" max={hoy} value={fecha} onChange={e=>elegir(e.target.value)}/></label>
 <button disabled={ocupado} onClick={()=>aplicar("parcial")}>Solución parcial</button>
 <button disabled={ocupado} onClick={()=>aplicar("resolver")}>Resolver</button></>}
 {perfil.rol==="administrador"&&<button className="borrar-seg" disabled={ocupado} onClick={()=>aplicar("borrar")}>Borrar gestión</button>}</div>
 {error&&<p role="alert">{error}</p>}</article>
}

type Fila={k:string,c:{enlace:string},r:{periodo:string},a:{descripcion:string,tipo:string,valorAbsoluto:number},g?:Gestion,vencida:boolean}
export function InformeGestiones({filas,dia,aviso,mapa}:{filas:Fila[],dia:string,aviso:number,mapa:Map<string,Gestion[]>}){
 const [filtro,cambiar]=useState("Todas"),[q,buscar]=useState("")
 const hasta=new Date(Date.parse(dia)+aviso*86400000).toISOString().slice(0,10)
 const datos=filas.map(x=>{
   const g=x.g
   const etiquetas=["Todas",estadoGestion(g,dia)]
   if(g)etiquetas.push("Atendidas")
   if(g&&!g.solucion){
     etiquetas.push("Pendientes")
     if(x.vencida)etiquetas.push("Vencidas")
     else if(g.plazo&&g.plazo<=hasta)etiquetas.push("Próximas")
   }
   return {...x,etiquetas}
 })
 const vistas=datos.filter(x=>x.etiquetas.includes(filtro)&&[x.c.enlace,x.g?.responsable,x.g?.nota,x.a.descripcion].join(" ").toLowerCase().includes(q.trim().toLowerCase())).sort((a,b)=>(a.g?.plazo||"z").localeCompare(b.g?.plazo||"z"))
 const cerradas=datos.filter(x=>x.g?.solucion).length
 return <section className="panel-firmantes"><h2>Informe de gestiones · {Math.round(100*cerradas/(datos.length||1))}% solucionadas</h2>
 <p>Última conciliación por cuenta hasta el mes elegido. Cada partida cuenta una vez según su gestión vigente. Las atendidas incluyen pendientes y solucionadas.</p>
 <div className="resumen-seg">{["Todas","Sin gestión","Atendidas","Pendientes","Parcial","Vencidas","Próximas","Solucionada"].map(f=>
 <button key={f} aria-pressed={filtro===f} onClick={()=>cambiar(f)}><strong>{datos.filter(x=>x.etiquetas.includes(f)).length}</strong>{f==="Parcial"?"Parciales":f==="Solucionada"?"Solucionadas":f}</button>)}</div>
 <p>Las parciales siguen pendientes y pueden vencer. Próximas incluye desde hoy hasta {hasta}.</p>
 <input type="search" aria-label="Buscar gestiones" placeholder="Cuenta, responsable o acción" value={q} onChange={e=>buscar(e.target.value)}/> · {vistas.length} partidas
 <div className="tabla-seg"><table><thead><tr><th>Cuenta / mes</th><th>Partida</th><th>Estado</th><th>Responsable y seguimiento</th></tr></thead>
 <tbody>{vistas.map(({k,c,r,a,g,vencida})=><tr key={k}><td>{c.enlace}<br/>{r.periodo}</td><td>{a.tipo} · {a.descripcion}<br/>{fmtCOP(a.valorAbsoluto)}</td>
 <td>{estadoGestion(g,dia)}{vencida&&g?.fechaParcial?" · Vencida":""}<br/>{g?.solucion||g?.plazo}</td>
 <td>{g?<details><summary>{g.responsable} · {g.nota}</summary>{mapa.get(k)?.map(t=><Registro key={t.id} g={t} vigente={t===g}/>)}</details>:"Registrar en Partidas"}</td></tr>)}</tbody></table></div>
 </section>
}
