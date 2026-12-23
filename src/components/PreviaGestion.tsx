import {useEffect,useRef} from "react"
import {createPortal} from "react-dom"
import {FormatoImpresion} from "./FormatoImpresion"
import {useFirmantes} from "./PanelFirmantes"
import type {Cuenta,ResultadoConciliacion} from "../types/domain"

export function PreviaGestion({c,r,cerrar}:{c:Cuenta,r:ResultadoConciliacion,cerrar:()=>void}){
 const {firmantes,error}=useFirmantes()
 const modal=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
   const d=modal.current!
   d.showModal()
   return ()=>d.close()
 },[])
 return createPortal(<dialog className="previa-gestion" ref={modal} onCancel={cerrar} aria-labelledby="titulo-previa">
   <div className="modal-cabecera">
     <h3 id="titulo-previa">{c.enlace} · {r.periodo} · Versión {r.version}</h3>
     <button disabled={!firmantes||!!error} onClick={()=>window.print()}>Imprimir / guardar PDF</button>
     <button onClick={cerrar}>Cerrar</button>
   </div>
   <div className="vista-previa-hoja">
     {firmantes&&!error?<FormatoImpresion cuenta={c} resultado={r} firmantes={firmantes}/>:<p>{error||"Cargando firmantes…"}</p>}
   </div>
 </dialog>,document.body)
}
