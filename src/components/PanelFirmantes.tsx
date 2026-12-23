import {useState,useEffect} from "react"
import {observarFirmas,guardarFirmas,type ConfigFirmas} from "../firebase/datos"
import {useAuth} from "../firebase/AuthContext"

export function useFirmantes(){
 const [config,actualizar]=useState<ConfigFirmas>()
 const [error,avisar]=useState("")
 useEffect(()=>observarFirmas(c=>{actualizar(c);avisar("")},()=>avisar("No se pudieron consultar los firmantes. Revise la conexión y los permisos de Firestore.")),[])
 return {config,firmantes:config?.firmantes,error}
}

export function PanelFirmantes(){
 const {perfil}=useAuth()
 const {config,error}=useFirmantes()
 const [edicion,editar]=useState<ConfigFirmas>()
 const [ocupado,guardar]=useState(false)
 const [mensaje,avisar]=useState("")
 if(perfil?.rol!=="administrador")return null
 if(error||!config)return <p role="status">{error||"Consultando firmantes…"}</p>
 const actual=edicion??config
 const conflicto=!!edicion&&edicion.revision!==config.revision
 function cambiar(i:number,campo:"nombre"|"rol",valor:string){
   avisar("")
   editar({...actual,firmantes:actual.firmantes.map((f,j)=>j===i?{...f,[campo]:valor}:f)})
 }
 return <section className="panel-firmantes" id="firmantes">
   <h2>Firmantes de las conciliaciones</h2>
   <p>Estos nombres y cargos aparecen en todas las cuentas y períodos, incluidos los ya verificados. Deje el nombre vacío si desea una línea para firma manual.</p>
   <form onSubmit={async e=>{
     e.preventDefault()
     if(!edicion||conflicto||ocupado)return
     guardar(true);avisar("")
     try{
       await guardarFirmas(edicion.firmantes,edicion.revision,perfil.uid)
       editar(undefined);avisar("Firmantes actualizados para todas las conciliaciones.")
     }catch(err){avisar(err instanceof Error?err.message:String(err))}finally{guardar(false)}
   }}>
     {actual.firmantes.map((f,i)=><div className="fila-firmante" key={i}>
       <strong>Firma {i+1}</strong>
       <label>Nombre completo<input disabled={ocupado} maxLength={100} placeholder="Nombre del firmante" value={f.nombre} onChange={e=>cambiar(i,"nombre",e.target.value)}/></label>
       <label>Cargo<input disabled={ocupado} maxLength={100} required value={f.rol} onChange={e=>cambiar(i,"rol",e.target.value)}/></label>
     </div>)}
     <button disabled={!edicion||ocupado||conflicto}>{ocupado?"Guardando…":"Guardar firmantes"}</button>
     {edicion&&<button type="button" disabled={ocupado} onClick={()=>{editar(undefined);avisar("")}}>{conflicto?"Cargar datos vigentes":"Cancelar"}</button>}
     <span role="status">{conflicto&&!ocupado?"Otro administrador cambió los datos. Revise la versión vigente.":mensaje}</span>
   </form>
 </section>
}
