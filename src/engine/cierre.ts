import type {Movimiento, PartidaAnterior, ResultadoConciliacion as Resultado} from "../types/domain"
import {centavos} from "./totales"
import {fechaOrigen} from "./control"

export const esAbonoIntereses = (m:Movimiento) =>
  m.valor > 0 && /\b(?:INTER[EÉ]S(?:ES)?|RENDIMIENTOS?)\b/i.test(m.descripcion) &&
  !/SALDO\s+PROMEDIO|REVERS|RETENCI[ÓO]N|COBRO|PAGO DE INTER[EÉ]S/i.test(m.descripcion)

export function tipoNatural(m:Movimiento):PartidaAnterior["tipo"] {
  return m.origen==="extracto" ? (m.valor>=0?"CBNL":"PBNL") : (m.valor>=0?"CLNB":"PLNB")
}

export function proyeccion(r:Resultado){
  const banco=r.pendientesExtracto.reduce((s,m)=>s+centavos(m.valor),0)
  const libro=r.pendientesLibro.reduce((s,m)=>s+centavos(m.valor),0)
  return (centavos(r.saldoPendiente)+banco-libro)/100
}

export function partidaNatural(m:Movimiento,periodo:string):PartidaAnterior{
  return {id:"manual-"+m.id,clasificacion:{original:{...m},motivo:""},descripcion:m.descripcion,tipo:tipoNatural(m),
    valorAbsoluto:Math.abs(m.valor),matched:true,fecha:fechaOrigen(m.fecha,periodo)}
}

export function calcularResto(movsExtracto:Movimiento[],movsLibro:Movimiento[],partidas:PartidaAnterior[]){
  const partidasBanco=partidas.filter(p=>["CBNL","PBNL","REND"].includes(p.tipo))
  const partidasLibro=partidas.filter(p=>["CLNB","PLNB"].includes(p.tipo))
  const sumar=(ms:Movimiento[],ps:PartidaAnterior[])=>ms.reduce((s,m)=>s+centavos(m.valor),0)
    +ps.reduce((s,p)=>s+centavos(p.valorAbsoluto)*(p.tipo==="PBNL"||p.tipo==="PLNB"?-1:1),0)
  const b=sumar(movsExtracto,partidasBanco),l=sumar(movsLibro,partidasLibro)
  const signosOpuestos=b!==0&&l!==0&&Math.sign(b)!==Math.sign(l)
  const valor=Math.abs(b-l)/100
  let restante:{tipo:PartidaAnterior["tipo"],valor:number}|null=null
  if(valor>0){
    const soloRend=!movsExtracto.length&&partidasBanco.every(p=>p.tipo==="REND")
    const tipo=signosOpuestos?(b>0?"CBNL":"PBNL"):Math.abs(b)>Math.abs(l)?(b<0?"PBNL":soloRend?"REND":"CBNL"):(l<0?"PLNB":"CLNB")
    restante={tipo,valor}
  }
  const alternativa=signosOpuestos?{tipo:l>0?"CLNB" as const:"PLNB" as const,valor}:null
  return {movsExtracto,movsLibro,partidas,restante,alternativa,signosOpuestos,banco:b/100,libro:l/100,
    cantidad:movsExtracto.length+movsLibro.length+partidas.length,diferencia:(b-l)/100}
}
