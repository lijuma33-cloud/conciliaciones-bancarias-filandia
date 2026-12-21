import type {PartidaAnterior, ResultadoConciliacion} from "../types/domain"
import {fechaOrigen} from "../engine/control"

function normalizar(valor:string|undefined,periodo:string){
  const f=String(valor??"").trim()
  if(!f)return ""
  const corta=/^(\d{1,2})[/-](\d{1,2})$/.exec(f)
  const anio=Number(periodo.slice(0,4))-(corta&&+corta[2]>+periodo.slice(5)?1:0)
  const iso=fechaOrigen(f,anio+periodo.slice(4)).split("T")[0]
  if(!/^\d{4}-\d\d-\d\d$/.test(iso))return ""
  const d=new Date(iso+"T00:00:00Z")
  return Number.isFinite(+d)&&d.toISOString().slice(0,10)===iso?iso:""
}

export function detalleImpresion(p:PartidaAnterior,r:ResultadoConciliacion){
  const original=p.clasificacion?.original
  const texto=p.descripcion?.trim()||original?.descripcion?.trim()||""
  const prefijo=/^(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d\d-\d\d)\s+[—–-]\s*/.exec(texto)
  const fechaTexto=normalizar(prefijo?.[1],r.periodo)
  let fecha=normalizar(p.fecha,r.periodo)||normalizar(original?.fecha,r.periodo)||fechaTexto
  if(!fecha&&p.id.startsWith("manual-resto-")){
    const snap=r.crucesManuales?.find(c=>c.snapshot?.partidasCreadasIds.includes(p.id))?.snapshot
    if(snap){
      const lado=["CBNL","PBNL","REND"].includes(p.tipo)?snap.extracto:snap.libro
      fecha=normalizar(lado[lado.length-1]?.fecha,r.periodo)
    }
  }
  const descripcion=(prefijo&&fechaTexto&&fecha===fechaTexto?texto.slice(prefijo[0].length):texto).trim()
  const [a,m]=r.periodo.split("-").map(Number)
  const corte=new Date(Date.UTC(a,m,0)).toISOString().slice(0,10)
  const dia=(fecha||corte).split("-").reverse().join("/")
  const concepto=descripcion||"Partida "+p.tipo+" (descripción pendiente)"
  return {fecha,descripcion,linea:(fecha?dia:"Corte "+dia+" (sin fecha original)")+" — "+concepto}
}
