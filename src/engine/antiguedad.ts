import type {Cuenta,PartidaAnterior,ResultadoConciliacion} from "../types/domain"
import {derivarPartidasAnteriores} from "./partidasAnteriores"
import {centavos} from "./totales"

export function ultimoPeriodo(h:{periodo:string}[],hasta:string){
 return h.reduce((mes,x)=>x.periodo<=hasta&&x.periodo>mes?x.periodo:mes,"")
}
export function pendientesGestion(r:ResultadoConciliacion|null){
 return derivarPartidasAnteriores(r).filter(a=>a.tipo!=="REND"&&centavos(a.valorAbsoluto)!==0)
}
export function agruparCuentas<T extends {c:Cuenta,a:PartidaAnterior,dias:number}>(filas:T[],limites:number[]){
 const cuentas=new Map<string,{c:Cuenta,detalle:T[],rangos:number[],total:number}>()
 for(const x of filas){
   const grupo=cuentas.get(x.c.id)??{c:x.c,detalle:[] as T[],rangos:[0,0,0,0,0],total:0}
   const i=limites.findIndex(l=>x.dias<=l)
   grupo.rangos[!Number.isFinite(x.dias)||x.dias<0?4:i<0?3:i]++
   grupo.detalle.push(x)
   grupo.total+=centavos(x.a.valorAbsoluto)
   cuentas.set(x.c.id,grupo)
 }
 return [...cuentas.values()].sort((x,y)=>x.c.banco.localeCompare(y.c.banco)||x.c.enlace.localeCompare(y.c.enlace,"es",{numeric:true}))
}
