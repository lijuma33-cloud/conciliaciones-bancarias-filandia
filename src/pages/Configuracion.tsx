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
 <button>Guardar preferencias</button></div><p role="status">{mensaje}</p></form></section></main>
}
