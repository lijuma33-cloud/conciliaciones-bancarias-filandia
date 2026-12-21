import {useState} from "react"
import {originalClasificado} from "../engine/reconciliar"
import {fmtCOP} from "../utils/normalizacion"
import type {PartidaAnterior} from "../types/domain"

type Tipo=PartidaAnterior["tipo"]
export function EditorPartida({partida:p,cambiar,quitar}:{partida:PartidaAnterior,
  cambiar:(tipo:Tipo,motivo:string)=>void,quitar:()=>void}){
  const [editar,abrir]=useState(false)
  const [tipo,elegir]=useState(p.tipo)
  const [motivo,escribir]=useState(p.clasificacion?.motivo??"")
  const original=originalClasificado(p)
  if(!original)return null
  if(editar)return <div className="edita-partida">
    <select aria-label="Nueva clasificación" value={tipo} onChange={e=>elegir(e.target.value as Tipo)}>
      <option value="CBNL">CBNL · Ingreso en banco</option>
      <option value="PBNL">PBNL · Pago en banco</option>
      <option value="CLNB">CLNB · Ingreso en libro</option>
      <option value="PLNB">PLNB · Pago en libro</option>
    </select>
    <input aria-label="Motivo de clasificación" placeholder="Motivo" value={motivo} onChange={e=>escribir(e.target.value)}/>
    <button onClick={()=>{
      if(tipo!==p.tipo&&!confirm("¿Cambiar de "+p.tipo+" a "+tipo+" y recalcular el saldo?"))return
      cambiar(tipo,motivo.trim());abrir(false)
    }}>Aplicar</button>
    <button onClick={()=>abrir(false)}>Cancelar</button>
  </div>
  return <div className="edita-partida">
    <button onClick={()=>{elegir(p.tipo);escribir(p.clasificacion?.motivo??"");abrir(true)}}>Editar</button>
    <button onClick={()=>{
      const aviso=p.clasificacion?"":"Registro antiguo. El signo se dedujo de la clasificación. "
      if(confirm(aviso+"¿Quitar la clasificación y devolver "+fmtCOP(original.valor)+" a pendientes del "+(original.origen==="libro"?"libro":"banco")+"?"))quitar()
    }}>Quitar clasificación</button>
  </div>
}
