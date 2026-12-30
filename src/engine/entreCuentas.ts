import type {Cuenta,Movimiento,PartidaAnterior,ResultadoConciliacion as R} from "../types/domain"
import type {Gestion} from "../firebase/seguimiento"
import {centavos} from "./totales"
import {derivarPartidasAnteriores} from "./partidasAnteriores"
import {gestionVigente} from "./antiguedad"

export const inicial={activo:true,dias:90,tolerancia:0,mismo:true,multiple:true,max:3,excluirRend:true,gestion:true,excluirSol:true}
export type Opciones=typeof inicial
export function preferencias(uid:string):Opciones{
 try{return {...inicial,...JSON.parse(localStorage.getItem("cruces:"+uid)||"{}")}}catch{return inicial}
}
export type FilaCuenta={c:Cuenta,ultima:R|null}
export type Item={k:string,cuenta:string,nombre:string,banco:string,periodo:string,ciclo:string,version:number,tipo:PartidaAnterior["tipo"],fecha:string,texto:string,ref:string,valor:number,g?:Gestion}
export type Estado="Confirmada"|"Descartada"|"Revisar después"|"Revertida"|"Solucionada"|"Pendiente"
export type Decision={clave:string,estado:Estado,claves:string[],autor:string,uid:string,fecha:string,revision:number,detalle:string,accion:string}
export function clavePartida(id:string,a:PartidaAnterior){
 return JSON.stringify([id,a.id.replace(/^(prev-arr-)+/,""),a.fecha,a.tipo,a.valorAbsoluto,a.descripcion])
}
export function inventario(filas:FilaCuenta[],mapa:Map<string,Gestion[]>){
 const items:Item[]=[]
 for(const {c,ultima:r} of filas){
   if(!r)continue
   const origen=new Map<string,Movimiento>()
   for(const m of r.pendientesExtracto)origen.set("prev-ext-"+m.id,m)
   for(const m of r.pendientesLibro)origen.set("prev-lib-"+m.id,m)
   for(const a of r.partidasConciliatorias)if(a.clasificacion)origen.set("prev-arr-"+a.id,a.clasificacion.original)
   for(const a of derivarPartidasAnteriores(r)){
     const valor=centavos(a.valorAbsoluto)
     if(!Number.isSafeInteger(valor)||valor<=0)continue
     const k=clavePartida(c.id,a),m=origen.get(a.id)
     items.push({k,cuenta:c.id,nombre:c.enlace,banco:c.banco,periodo:r.periodo,ciclo:r.ciclo??"inicial",version:r.version,
       tipo:a.tipo,fecha:a.fecha||"",texto:[a.descripcion,m?.detalle].filter(Boolean).join(" · "),ref:m?.referencia||"",valor,
       g:gestionVigente(mapa.get(k)??[],r.periodo,r.ciclo)})
   }
 }
 return items
}
export const banco=(x:Item)=>["CBNL","PBNL","REND"].includes(x.tipo)
export const claveGrupo=(xs:Item[])=>JSON.stringify(xs.map(x=>x.k).sort())
const dia=(x:Item)=>/^\d{4}-\d\d-\d\d$/.test(x.fecha)?Date.parse(x.fecha)/86400000:NaN
const palabras=(s:string)=>s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toUpperCase().match(/[A-Z0-9]{4,}/g)?.filter(w=>!"BANCO PAGO PAGOS INTERNET BANCA CUENTA CONSIGNACION TRANSFERENCIA MOVIMIENTO TRASLADO PROPIO EFECTIVO RECAUDO LOCAL REFERENCIA INTERBANCARIO".split(" ").includes(w))??[]
export function comparar(xs:Item[]){
 const b=xs.filter(banco),l=xs.filter(x=>!banco(x))
 const suma=(a:Item[])=>a.reduce((s,x)=>s+x.valor,0)
 const fechas=xs.map(dia),dias=Math.max(...fechas)-Math.min(...fechas)
 const tokens=(a:Item[])=>new Set(a.flatMap(x=>palabras(x.texto+" "+x.ref)))
 const libro=tokens(l),comunes=[...tokens(b)].filter(t=>libro.has(t))
 const ref=b.some(x=>x.ref.trim()&&l.some(y=>x.ref.trim()===y.ref.trim()))
 const evidencia=ref?"Referencia igual":comunes.some(t=>/\d{4}/.test(t))?"Documento o número compartido":comunes.length>=2?"Texto o tercero similar":"Solo importe y fecha"
 const valor=suma(b),delta=valor-suma(l)
 return {xs,clave:claveGrupo(xs),valor,delta,dias,evidencia,nivel:"Baja",fuerte:ref||comunes.some(t=>/\d{4}/.test(t))||comunes.length>=2}
}
export type Cruce=ReturnType<typeof comparar>&{estado:Estado,d?:Decision}
export function detectar(items:Item[],o:Opciones,decisiones:Decision[]){
 const mapa=new Map(items.map(x=>[x.k,x])),dec=new Map(decisiones.map(d=>[d.clave,d]))
 const usadas=new Set(decisiones.filter(d=>d.estado==="Confirmada").flatMap(d=>d.claves))
 const vistos=new Set<string>(),lista:Cruce[]=[],frecuencia=new Map<string,number>()
 const margen=centavos(o.tolerancia)
 let limitado=false,intentos=0
 function agregar(xs:Item[],guardada?:Decision){
   const validas=xs.map(dia).filter(Number.isFinite)
   if(!guardada&&validas.length>1&&Math.max(...validas)-Math.min(...validas)>o.dias)return
   const c=comparar(xs)
   if(vistos.has(c.clave))return
   const d=guardada||dec.get(c.clave)
   if(!guardada&&(Math.abs(c.delta)>margen||c.dias>o.dias||xs.some(x=>usadas.has(x.k))))return
   vistos.add(c.clave)
   let estado:Estado=d?.estado==="Revertida"?"Pendiente":d?.estado??"Pendiente"
   if(estado==="Confirmada"&&xs.every(x=>x.g?.solucion))estado="Solucionada"
   if(estado!=="Descartada"&&estado!=="Solucionada")for(const x of xs)frecuencia.set(x.k,(frecuencia.get(x.k)||0)+1)
   lista.push({...c,d,estado})
 }
 for(const d of decisiones){
   if(d.estado==="Revertida")continue
   const xs=d.claves.map(k=>mapa.get(k)).filter((x):x is Item=>!!x)
   if(xs.length===d.claves.length&&(d.estado!=="Revisar después"||!xs.some(x=>usadas.has(x.k))))agregar(xs,d)
 }
 const elegibles=o.activo?items.filter(x=>!usadas.has(x.k)&&(!o.excluirRend||x.tipo!=="REND")&&(!o.excluirSol||!x.g?.solucion)&&(o.gestion||!x.g||x.g.solucion)):[]
 const grupos=new Map<string,Item[]>()
 for(const x of elegibles){
   const key=JSON.stringify([x.cuenta,banco(x),x.tipo.startsWith("P")])
   if(!grupos.has(key))grupos.set(key,[])
   grupos.get(key)!.push(x)
 }
 for(const a of grupos.values())a.sort((x,y)=>x.valor-y.valor)
 // Buscar el complemento en una lista ordenada, también para pares y ternas.
 exterior:for(const n of [1,2,3]){
   if(n>1&&(!o.multiple||n>o.max))break
   for(const x of elegibles){
     if(n===1&&!banco(x))continue
     for(const a of grupos.values()){
       const y=a[0]
       if(x.cuenta===y.cuenta||banco(x)===banco(y)||(!o.mismo&&x.banco===y.banco)||x.tipo.startsWith("P")!==y.tipo.startsWith("P"))continue
       function buscar(inicio:number,faltan:number,resto:number,prev:Item[]){
         if(++intentos>600000||lista.length>=4000){limitado=true;return}
         let i=inicio,fin=a.length
         if(faltan===1)while(i<fin){
           const m=(i+fin)>>1
           if(a[m].valor<resto-margen)i=m+1
           else fin=m
         }
         for(;i<=a.length-faltan&&a[i].valor*faltan<=resto+margen;i++){
           const z=a[i]
           if(++intentos>600000||lista.length>=4000){limitado=true;return}
           if(Math.abs(dia(x)-dia(z))>o.dias)continue
           if(faltan===1)agregar([x,...prev,z])
           else buscar(i+1,faltan-1,resto-z.valor,[...prev,z])
           if(limitado)return
         }
       }
       buscar(0,n,x.valor,[])
       if(limitado)break exterior
     }
   }
 }
 for(const c of lista){
   const unica=!limitado&&c.xs.every(x=>frecuencia.get(x.k)===1)
   c.nivel=c.delta||!Number.isFinite(c.dias)?"Baja":!unica?"Baja":c.dias===0&&c.fuerte?"Muy alta":c.dias<=3?"Alta":c.dias<=15?"Media":"Baja"
 }
 const orden=["Muy alta","Alta","Media","Baja"]
 lista.sort((a,b)=>orden.indexOf(a.nivel)-orden.indexOf(b.nivel)||a.xs.length-b.xs.length||a.dias-b.dias)
 return {lista,limitado}
}

export function consultarValor(filas:FilaCuenta[],items:Item[],valor:number){
 const datos=items.filter(x=>x.valor===valor).map(x=>({cuenta:x.nombre,mes:x.periodo,origen:banco(x)?"Banco":"Libro",fecha:x.fecha,concepto:x.texto+" "+x.ref,estado:x.g?.solucion?"Solucionada":x.tipo}))
 for(const {c,ultima:r} of filas){
   if(!r)continue
   const sumar=(v:number,origen:string,concepto:string,fecha="")=>{
     if(Math.abs(centavos(v))===valor)datos.push({cuenta:c.enlace,mes:r.periodo,origen,fecha,concepto,estado:"Conciliado · solo consulta"})
   }
   const mov=(m:Movimiento)=>sumar(m.valor,m.origen==="extracto"?"Banco":"Libro",[m.descripcion,m.detalle,m.referencia].filter(Boolean).join(" "),m.fecha)
   for(const a of r.cruzados){
     a.extractoMovs?.forEach(mov);a.libroMovs?.forEach(mov)
     if(!a.extractoMovs?.length&&a.extractoValor!=null)sumar(a.extractoValor,"Banco",a.extractoTexto||a.extractoDescripcion||a.extractoId,a.extractoFecha)
     if(!a.libroMovs?.length&&a.libroIds?.length===1&&a.extractoValor!=null)sumar(a.extractoValor,"Libro · importe del cruce",a.libroDescripcion||a.libroIds[0])
   }
   for(const a of r.partidasCruzadas??[])sumar(a.valor,a.origen==="extracto"?"Banco":"Libro",a.movimientoDescripcion)
   for(const a of r.crucesManuales??[]){
     if(a.snapshot){
       a.snapshot.extracto.forEach(mov);a.snapshot.libro.forEach(mov)
       a.snapshot.partidasQuitadas.forEach(x=>sumar(x.valorAbsoluto,x.tipo,x.descripcion,x.fecha))
     }else a.elementos.forEach(x=>sumar(x.valor,"Manual",x.texto))
   }
 }
 return datos
}

export function estadisticas(lista:Cruce[]){
 const ocupadas=new Set<string>(),cuentas=new Map<string,Set<string>>()
 let confirmado=0,potencial=0
 for(const c of lista){
   if(c.estado==="Solucionada"||c.estado==="Descartada")continue
   for(const x of c.xs){
     if(!cuentas.has(x.nombre))cuentas.set(x.nombre,new Set())
     cuentas.get(x.nombre)!.add(x.k)
   }
   if(c.estado==="Confirmada")confirmado+=c.valor
   else if(!c.xs.some(x=>ocupadas.has(x.k))){
     potencial+=c.valor
     c.xs.forEach(x=>ocupadas.add(x.k))
   }
 }
 return {confirmado,potencial,ranking:[...cuentas].map(([nombre,ks])=>({nombre,n:ks.size})).sort((a,b)=>b.n-a.n)}
}
