import {useEffect,useRef} from "react"
import {createPortal} from "react-dom"
import {FormatoImpresion} from "./FormatoImpresion"
import {FIRMANTES_DEFECTO} from "../config/entidad"
import type {Cuenta,ResultadoConciliacion} from "../types/domain"

export function PreviaGestion({c,r,cerrar}:{c:Cuenta,r:ResultadoConciliacion,cerrar:()=>void}){
 const modal=useRef<HTMLDialogElement>(null)
 useEffect(()=>{
   const d=modal.current!
   d.showModal()
   return ()=>d.close()
 },[])
 return createPortal(<dialog className="previa-gestion" ref={modal} onCancel={cerrar} aria-labelledby="titulo-previa">
   <div className="modal-cabecera">
     <h3 id="titulo-previa">{c.enlace} · {r.periodo} · Versión {r.version}</h3>
     <button onClick={()=>window.print()}>Imprimir / guardar PDF</button>
     <button onClick={cerrar}>Cerrar</button>
   </div>
   <div className="vista-previa-hoja">
     <FormatoImpresion cuenta={c} resultado={r} firmantes={FIRMANTES_DEFECTO}/>
   </div>
 </dialog>,document.body)
}
