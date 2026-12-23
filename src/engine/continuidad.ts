import type {Movimiento,PartidaAnterior as P,ResultadoConciliacion as R,LibroNormalizado} from "../types/domain"
import {centavos,calcularTotales} from "./totales"
import {recalcularSaldoPendiente} from "./reconciliar"
import {proyeccion} from "./cierre"

export function indicadores(r:R){
  const efecto=(r.regularizaciones??[]).reduce((s,x)=>s+centavos(x.efecto),0)
  const heredada=r.diferenciaApertura==null?null:(centavos(r.diferenciaApertura)+efecto)/100
  const final=proyeccion(r)
  return {heredada,mes:heredada==null?null:(centavos(final)-centavos(heredada))/100,final}
}

export function revisarLibro(l:LibroNormalizado,periodo:string,numero?:string){
  const digitos=(x:string)=>x.replace(/\D/g,"").replace(/^0+/,"")
  const n=digitos(numero||""),c=digitos(l.cuentaLibro||"")
  if(n&&c&&!c.endsWith(n)&&!(n.length===4&&c.slice(-5,-1)===n))throw Error("El número del libro no corresponde a la cuenta.")
  if(l.movimientos.some(m=>!m.fecha.startsWith(periodo+"-")))throw Error("Se esperaba el libro de "+periodo+".")
  if(l.movimientos.reduce((v,m)=>v+centavos(m.valor),centavos(l.saldoAnterior))!==centavos(l.saldoFinal))
    throw Error("El saldo del libro no coincide con los movimientos.")
}

type Cambio={tipo:string,antes?:Movimiento,ahora?:Movimiento}
const texto=(s?:string)=>(s||"").trim().toUpperCase().replace(/\s+/g," ")
const clave=(m:Movimiento)=>texto(m.referencia)||m.fecha+" "+texto(m.descripcion)
export function compararLibros(antes:Movimiento[],ahora:Movimiento[]){
  const cambios:Cambio[]=[]
  const grupos=new Map<string,{a:Movimiento[],b:Movimiento[]}>()
  for(const [filas,lado] of [[antes,"a"],[ahora,"b"]] as const)for(const m of filas){
    const k=clave(m)
    if(!grupos.has(k))grupos.set(k,{a:[],b:[]})
    grupos.get(k)![lado].push(m)
  }
  for(const {a,b} of grupos.values()){
    const quedan=a.filter(m=>{
      const i=b.findIndex(x=>x.fecha===m.fecha&&centavos(x.valor)===centavos(m.valor)&&texto(x.descripcion)===texto(m.descripcion)&&texto(x.detalle)===texto(m.detalle))
      if(i<0)return true
      b.splice(i,1);return false
    })
    if(quedan.length===1&&b.length===1) cambios.push({tipo:"Modificado",antes:quedan[0],ahora:b[0]})
    else{
      for(const m of quedan)cambios.push({tipo:"Solo en original",antes:m})
      for(const m of b)cambios.push({tipo:"Solo en actualizado",ahora:m})
    }
  }
  return cambios
}

export function efectoCambio(p:P,n:P|null){
  const valor=(x:P|null)=>x?centavos(calcularTotales({saldoLibro:0,saldoExtracto:0,partidasConciliatorias:[x]}).saldoPendiente):0
  return (valor(n)-valor(p))/100
}
export function regularizar(r:R,id:string,n:P|null,motivo:string,perfil:{uid:string,nombre:string,rol:string}){
  if(perfil.rol!=="administrador"||!motivo.trim()||r.verificado||["Aprobada","Cerrada"].includes(r.etapa||""))throw Error("Se necesita un administrador, una conciliación editable y un motivo.")
  const p=r.partidasConciliatorias.find(x=>x.id===id)
  if(!p||p.matched||!id.startsWith("prev-")||r.sugerencias?.some(s=>s.partidaIds.includes(id)))throw Error("Primero resuelva el cruce o la sugerencia de esta partida.")
  if(n&&(n.id!==id||!n.descripcion.trim()||!Number.isSafeInteger(centavos(n.valorAbsoluto))||centavos(n.valorAbsoluto)<=0||n.matched))throw Error("Revise la partida y su valor.")
  const registro={antes:p,despues:n,efecto:efectoCambio(p,n),motivo:motivo.trim(),fecha:new Date().toISOString(),usuario:perfil.nombre,uid:perfil.uid}
  return recalcularSaldoPendiente({...r,verificado:false,verificadoPor:undefined,verificadoEn:undefined,
    regularizaciones:[...(r.regularizaciones??[]),registro],
    partidasConciliatorias:r.partidasConciliatorias.flatMap(x=>x.id!==id?[x]:n?[n]:[])})
}
