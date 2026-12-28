import {collection,doc,getDoc,onSnapshot,runTransaction,serverTimestamp,orderBy,query} from "firebase/firestore"
import {db} from "./config"
import type {ResultadoConciliacion as R} from "../types/domain"

export type Borrador={base:number,r:R,fecha:string,revision:string}
export type Gestion={id?:string,revision?:number,fechaParcial?:string,fechaGestion?:string,lote?:string,periodo?:string,ciclo?:string,fecha:string,responsable:string,nota:string,plazo:string,soporte?:string,solucion:string,autor:string,uid:string,k:string}
const carpeta=(uid:string)=>collection(db,"usuarios",uid,"borradores")
export const idBorrador=(id:string,p:string,ciclo?:string)=>id+"_"+p+(ciclo&&ciclo!=="inicial"?"_"+ciclo:"")
const ref=(uid:string,id:string,p:string,ciclo?:string)=>doc(carpeta(uid),idBorrador(id,p,ciclo))

export async function recuperar(uid:string,id:string,p:string,ciclo?:string){
 return (await getDoc(ref(uid,id,p,ciclo))).data() as Borrador|undefined
}
export function listarBorradores(uid:string,mostrar:(b:Borrador[])=>void,error:(e:Error)=>void){
 return onSnapshot(query(carpeta(uid),orderBy("fecha","desc")),s=>mostrar(s.docs.map(d=>d.data() as Borrador)),error)
}
export function guardarBorrador(uid:string,r:R,base:number,anterior:string|null){
 const d=ref(uid,r.cuentaId,r.periodo,r.ciclo)
 const revision=crypto.randomUUID()
 return runTransaction(db,async tx=>{
   const existente=(await tx.get(d)).data()
   if((existente?.revision??null)!==anterior)throw Error("El borrador cambió en otra sesión. Recargue antes de continuar.")
   tx.set(d,{base,r,fecha:new Date().toISOString(),revision})
   return revision
 })
}
export function quitarBorrador(uid:string,id:string,p:string,revision:string,ciclo?:string){
 const d=ref(uid,id,p,ciclo)
 return runTransaction(db,async tx=>{
   if((await tx.get(d)).data()?.revision===revision)tx.delete(d)
 })
}
export function observarPeriodo(id:string,p:string,avisar:(v:number,ciclo:string)=>void){
 return onSnapshot(doc(db,"cuentas",id,"conciliaciones",p),s=>{
   if(s.metadata.hasPendingWrites)return
   const cab=s.data()
   avisar(cab?.archivada?0:cab?.version??0,cab?.ciclo??"inicial")
 },()=>{})
}
export function gestiones(mostrar:(mapa:Map<string,Gestion[]>)=>void,error:(e:Error)=>void){
 return onSnapshot(query(collection(db,"gestiones"),orderBy("creada","desc")),s=>{
   const mapa=new Map<string,Gestion[]>()
   for(const d of s.docs){
     const {creada,...datos}=d.data()
     const g={...datos,id:d.id} as Gestion
     if(!mapa.has(g.k))mapa.set(g.k,[])
     mapa.get(g.k)!.push(g)
   }
   mostrar(mapa)
 },error)
}
export async function registrarGestiones(claves:string[],datos:Omit<Gestion,"k">){
 const unicas=[...new Set(claves)]
 if(!unicas.length||!datos.responsable.trim()||!datos.nota.trim())throw Error("Seleccione partidas e indique responsable y acción.")
 const lote=crypto.randomUUID()
 const documentos=unicas.map(k=>({k,ref:doc(collection(db,"gestiones"))}))
 await runTransaction(db,async tx=>{
   for(const {ref,k} of documentos)tx.set(ref,{...datos,k,lote,creada:serverTimestamp()})
 })
 return unicas.length
}

export async function cambiarGestion(g:Gestion,usuario:{uid:string,rol:string},modo:"parcial"|"resolver"|"borrar",fecha:string){
 return aplicarCambios([g],usuario,modo,fecha)
}

export function resolverGestiones(lista:Gestion[],usuario:{uid:string,rol:string},fecha:string){
 return aplicarCambios(lista,usuario,"resolver",fecha)
}

async function aplicarCambios(lista:Gestion[],usuario:{uid:string,rol:string},modo:"parcial"|"resolver"|"borrar",fecha:string){
 if(!lista.length||lista.some(g=>!g.id))throw Error("Seleccione gestiones vigentes.")
 const unicas=[...new Map(lista.map(g=>[g.id,g])).values()]
 if(modo==="borrar"&&usuario.rol!=="administrador")throw Error("Solo el administrador puede borrar.")
 if(modo!=="borrar"&&(!fecha||!Number.isFinite(Date.parse(fecha))||new Date(fecha).toISOString().slice(0,10)!==fecha||fecha>new Date().toLocaleDateString("sv-SE",{timeZone:"America/Bogota"})))throw Error("Indique una fecha válida hasta hoy.")
 const filas=unicas.map(g=>({g,ref:doc(db,"gestiones",g.id!)}))
 return runTransaction(db,async tx=>{
   await Promise.all(filas.map(async ({g,ref})=>{
   const actual=(await tx.get(ref)).data()
   if(!actual||actual.revision!==g.revision)throw Error("Esta gestión cambió. Revise el registro.")
   if(modo==="resolver"&&actual.solucion)throw Error("Una gestión ya fue resuelta. Revise la selección.")
   }))
   for(const {g,ref} of filas){
   if(modo==="borrar"){tx.delete(ref);continue}
   tx.set(ref,{solucion:modo==="resolver"?fecha:"",fechaParcial:modo==="parcial"?fecha:g.fechaParcial||"",
    actualizadoPor:usuario.uid,actualizadaEn:serverTimestamp(),revision:(g.revision??0)+1},{merge:true})
   }
   return filas.length
 })
}
