import {collection,doc,onSnapshot,query,runTransaction,serverTimestamp} from "firebase/firestore"
import {db} from "./config"
import {type Cruce,type Decision,type Estado} from "../engine/entreCuentas"
type Usuario={uid:string,nombre:string,rol:string}
export function observarCruces(recibir:(d:Decision[])=>void,error:(e:Error)=>void){
 return onSnapshot(query(collection(db,"relaciones")),s=>recibir(s.docs.map(d=>d.data() as Decision)),error)
}
export function observarEventos(recibir:(d:Decision[])=>void,error:(e:Error)=>void){
 return onSnapshot(query(collection(db,"eventosRelacion")),s=>recibir(s.docs.map(d=>d.data() as Decision).sort((a,b)=>b.fecha.localeCompare(a.fecha))),error)
}
async function identificador(s:string){
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s))
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")
}
export type Accion="Confirmada"|"Descartada"|"Revisar después"|"Revertida"|"Gestionar"|"Resolver"
export function revertirDecision(d:Decision,u:Usuario){
 return aplicar({clave:d.clave,d,xs:[]},u,"Revertida")
}
export function decidir(c:Cruce,u:Usuario,accion:Accion,datos?:{responsable:string,nota:string,plazo:string,solucion:string}){
 return aplicar(c,u,accion,datos)
}
async function aplicar(c:Pick<Cruce,"clave"|"d"|"xs">,u:Usuario,accion:Accion,datos={responsable:"",nota:"",plazo:"",solucion:""}){
 const xs=c.xs,claves=accion==="Revertida"&&c.d?c.d.claves:xs.map(x=>x.k).sort()
 if(claves.length<2||claves.length>4||new Set(claves).size!==claves.length||JSON.stringify(claves)!==c.clave)throw Error("Revise la selección.")
 const id=await identificador(c.clave),ref=doc(db,"relaciones",id)
 const reservas=await Promise.all(claves.map(identificador))
 const evento=doc(collection(db,"eventosRelacion"))
 const hoy=new Date().toLocaleDateString("sv-SE",{timeZone:"America/Bogota"})
 if(accion==="Resolver"&&(!datos.solucion||!Number.isFinite(Date.parse(datos.solucion))||new Date(datos.solucion).toISOString().slice(0,10)!==datos.solucion||datos.solucion>hoy))throw Error("Revise la fecha de solución.")
 if(accion==="Gestionar"&&(!datos.responsable.trim()||!datos.nota.trim()))throw Error("Indique responsable y acción.")
 const conjunta=accion==="Gestionar"||accion==="Resolver"
 return runTransaction(db,async tx=>{
   const previa=(await tx.get(ref)).data() as Decision|undefined
   if(previa?.revision!==c.d?.revision||(previa&&previa.clave!==c.clave))throw Error("La decisión cambió en otra sesión. Revise el historial.")
   const confirmada=previa?.estado==="Confirmada"
   if(accion==="Revertida"&&u.rol!=="administrador")throw Error("Solo el administrador puede revertir.")
   if(conjunta!==confirmada&&accion!=="Revertida")throw Error("Confirme primero la relación o solicite su reversión.")
   if(accion==="Revertida"&&!previa)throw Error("No hay decisión para revertir.")
   const refs=reservas.map(k=>doc(db,"reservasRelacion",k))
   for(const r of refs){
     const reserva=(await tx.get(r)).data()
     if(confirmada?reserva?.relacion!==id:accion==="Confirmada"&&reserva)throw Error("Otra relación ya utiliza una partida. Revise las confirmaciones.")
   }
   if(accion!=="Revertida"){
     for(const x of xs){
       const cab=(await tx.get(doc(db,"cuentas",x.cuenta,"conciliaciones",x.periodo))).data()
       if(!cab||cab.archivada||cab.version!==x.version||(cab.ciclo??"inicial")!==x.ciclo)throw Error("Cambió la conciliación de "+x.nombre+". Actualice el informe.")
       if(accion==="Confirmada"&&x.g?.solucion)throw Error("Una partida ya está solucionada.")
       if(conjunta&&x.g?.id){
         const g=(await tx.get(doc(db,"gestiones",x.g.id))).data()
         if(!g||g.revision!==x.g.revision||g.k!==x.k)throw Error("Una gestión cambió. Revise las partidas.")
       }
     }
   }
   if(accion==="Confirmada")for(const r of refs)tx.set(r,{relacion:id})
   if(accion==="Revertida"&&confirmada)for(const r of refs)tx.delete(r)
   if(conjunta)for(const x of xs){
     if(x.g?.solucion)continue
     if(accion==="Resolver"&&x.g?.id){
       tx.set(doc(db,"gestiones",x.g.id),{solucion:datos.solucion,fechaParcial:x.g.fechaParcial||"",actualizadoPor:u.uid,actualizadaEn:serverTimestamp(),revision:(x.g.revision??0)+1},{merge:true})
     }else{
       tx.set(doc(collection(db,"gestiones")),{k:x.k,periodo:x.periodo,ciclo:x.ciclo,lote:evento.id,fechaGestion:hoy,fecha:new Date().toLocaleString("es-CO"),autor:u.nombre,uid:u.uid,
         responsable:accion==="Resolver"?u.nombre:datos.responsable.trim(),nota:accion==="Resolver"?"Corrección entre cuentas confirmada":datos.nota.trim(),plazo:accion==="Resolver"?"":datos.plazo,solucion:accion==="Resolver"?datos.solucion:"",creada:serverTimestamp()})
     }
   }
   const estado:Estado=conjunta?"Confirmada":accion
   const registro={estado,clave:c.clave,claves,reservas,autor:u.nombre,uid:u.uid,fecha:new Date().toISOString(),revision:(previa?.revision??0)+1,
     detalle:!xs.length&&previa?previa.detalle:xs.map(x=>x.nombre+" · "+x.periodo+" · "+x.tipo+" · "+(x.valor/100).toLocaleString("es-CO",{minimumFractionDigits:2})).join(" / "),
     accion,evento:evento.id,relacion:id,creada:serverTimestamp()}
   tx.set(ref,registro)
   tx.set(evento,registro)
 })
}
