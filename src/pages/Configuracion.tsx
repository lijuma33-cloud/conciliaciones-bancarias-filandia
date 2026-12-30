import {preferencias,inicial} from "../engine/entreCuentas"
import {useState} from "react"
import {PanelFirmantes} from "../components/PanelFirmantes"
import {useAuth} from "../firebase/AuthContext"

export function Configuracion(){
 const uid=useAuth().perfil!.uid
 const [mensaje,avisar]=useState("")
 const rangos:number[]=JSON.parse(localStorage.getItem("rangos:"+uid)||"[30,60,90]")
 return <main><h1>Configuración</h1>
 <p>Los firmantes se comparten entre todas las cuentas y usuarios.</p>
 <PanelFirmantes/>
 <section className="panel-firmantes"><h2>Mis preferencias de seguimiento</h2>
 <p>Se aplican en este navegador a Partidas y Alertas.</p>
 <form onChange={()=>avisar("")} onSubmit={e=>{
   e.preventDefault()
   const datos=new FormData(e.currentTarget)
   const dias=datos.getAll("dias").map(Number)
   if(!dias.every((v,i)=>v>(dias[i-1]||0)))return avisar("Los tres límites deben estar en orden creciente.")
   localStorage.setItem("rangos:"+uid,JSON.stringify(dias))
   localStorage.setItem("aviso:"+uid,String(datos.get("aviso")))
   avisar("Preferencias guardadas.")
 }}>
 <div className="acciones-seg">{rangos.map((v,i)=><label key={i}>Límite {i+1} en días<input type="number" name="dias" required min="1" defaultValue={v}/></label>)}
 <label>Aviso previo en días<input type="number" name="aviso" min="0" max="365" required defaultValue={localStorage.getItem("aviso:"+uid)??7}/></label>
 <button>Guardar preferencias</button></div><p role="status">{mensaje}</p></form></section><PreferenciasCruces key={uid} uid={uid}/></main>
}

function PreferenciasCruces({uid}:{uid:string}){
 const [op,set]=useState(()=>preferencias(uid))
 const [mensaje,avisar]=useState("")
 const campos={activo:"Detectar coincidencias automáticamente",mismo:"Comparar cuentas del mismo banco",multiple:"Buscar sumas de varios movimientos",excluirRend:"Excluir rendimientos",gestion:"Incluir partidas con gestión pendiente",excluirSol:"Excluir partidas solucionadas"}
 return <section className="panel-firmantes"><h2>Cruces entre cuentas</h2>
 <p>Preferencias personales de este navegador. Las decisiones guardadas quedan en el historial compartido.</p>
 <form onChange={()=>avisar("")} onSubmit={e=>{e.preventDefault();localStorage.setItem("cruces:"+uid,JSON.stringify(op));avisar("Preferencias de cruces guardadas.")}}>
 <div className="opciones-cruces">{(Object.keys(campos) as (keyof typeof campos)[]).map(k=><label key={k}><input type="checkbox" checked={op[k]} onChange={e=>set({...op,[k]:e.target.checked})}/> {campos[k]}</label>)}</div>
 <div className="acciones-seg">
 <label>Máximo de días<input type="number" min="0" required value={op.dias} onChange={e=>set({...op,dias:Number(e.target.value)})}/></label>
 <label>Tolerancia en pesos<input type="number" min="0" step="0.01" required value={op.tolerancia} onChange={e=>set({...op,tolerancia:Number(e.target.value)})}/></label>
 <label>Máximo por suma<select disabled={!op.multiple} value={op.max} onChange={e=>set({...op,max:Number(e.target.value)})}><option>2</option><option>3</option></select></label>
 <button>Guardar preferencias de cruces</button>
 <button type="button" onClick={()=>{set(inicial);avisar("Pulsa Guardar para aplicar los valores iniciales.")}}>Restablecer valores</button></div>
 <p role="status">{mensaje}</p></form></section>
}
