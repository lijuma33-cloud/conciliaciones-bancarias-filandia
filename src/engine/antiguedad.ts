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

export function gestionVigente<T extends {periodo?:string,ciclo?:string,fecha:string,solucion:string,revision?:number}>(lista:T[],periodo:string,ciclo="inicial"){
 return lista.find(g=>{
   if(g.periodo)return g.periodo===periodo&&(g.ciclo??"inicial")===ciclo
   // Los registros históricos no guardaban el período. Usar el mes de la solución o del registro.
   const fecha=g.fecha.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/)
   const mes=(!g.revision&&g.solucion?.slice(0,7))||(fecha?fecha[3]+"-"+fecha[2].padStart(2,"0"):"")
   return mes===periodo
 })
}
export function cuentasGestionadas(filas:{c:{id:string},g?:unknown}[]){
 const pendientes=new Set(filas.filter(x=>!x.g).map(x=>x.c.id))
 return new Set(filas.filter(x=>!pendientes.has(x.c.id)).map(x=>x.c.id))
}

export function gestionVencida(g:{plazo:string,solucion:string}|undefined,hoy:string){
 return !!g?.plazo&&!g.solucion&&g.plazo<hoy
}

export function estadoGestion(g:{solucion:string,fechaParcial?:string,plazo:string}|undefined,hoy:string){
 if(!g)return "Sin gestión"
 if(g.solucion)return "Solucionada"
 if(g.fechaParcial)return "Parcial"
 return gestionVencida(g,hoy)?"Vencida":"Pendiente"
}
