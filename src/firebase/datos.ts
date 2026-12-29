import {idBorrador} from "./seguimiento"
import { completarRendimiento } from "../engine/totales";
// ══════════════════════════════════════════════════════════════════
// Capa de acceso a Firestore. Toda escritura de conciliación crea una
// nueva versión en vez de sobrescribir (sección 13 del proyecto: "NO
// quiero que una nueva conciliación destruya silenciosamente la
// anterior").
// ══════════════════════════════════════════════════════════════════
import {
  collection,
  doc,
  getDoc,
  getDocs, onSnapshot,
  setDoc,
  addDoc,
  runTransaction, updateDoc,
  serverTimestamp,
  deleteField,
  where,
} from "firebase/firestore";
import { db } from "./config";
import {FIRMANTES_DEFECTO} from "../config/entidad"
import type {Firmante} from "../components/FormatoImpresion"
import type { Cuenta, ResultadoConciliacion, Usuario } from "../types/domain";

export async function listarCuentas(): Promise<Cuenta[]> {
  const snap = await getDocs(collection(db, "cuentas"));
  return snap.docs.filter(d=>!d.data().archivada).map((d) => d.data() as Cuenta);
}

export async function obtenerCuenta(cuentaId: string): Promise<Cuenta | null> {
  const snap = await getDoc(doc(db, "cuentas", cuentaId));
  return snap.exists() && !snap.data().archivada ? (snap.data() as Cuenta) : null;
}

export async function guardarCuenta(cuenta: Cuenta): Promise<void> {
  const ref = doc(db, "cuentas", cuenta.id)
  await runTransaction(db,async tx=>{
    if((await tx.get(ref)).data()?.archivada)throw Error("Cuenta archivada. Restáurela desde la papelera.")
    tx.set(ref,cuenta)
  })
}

/** Fija (o quita, con null) el primer período a conciliar de una cuenta. */
export async function actualizarPeriodoInicio(cuentaId: string, periodoInicio: string | null): Promise<void> {
  await setDoc(
    doc(db, "cuentas", cuentaId),
    { periodoInicio: periodoInicio ?? deleteField() },
    { merge: true }
  );
}

/**
 * Última versión guardada de la conciliación de un período (o null si no existe).
 * Desempata por fecha de guardado: si por error hay dos versiones con el mismo
 * número (bug anterior), gana la guardada más recientemente.
 */
export async function obtenerUltimaConciliacion(
  cuentaId: string,
  periodo: string
): Promise<ResultadoConciliacion | null> {
  const cabecera=(await getDoc(doc(db,"cuentas",cuentaId,"conciliaciones",periodo))).data()
  if(cabecera?.archivada)return null
  if(cabecera?.ultimaId){
    const actual=await getDoc(doc(db,"cuentas",cuentaId,"conciliaciones",periodo,"versiones",cabecera.ultimaId))
    if(actual.exists()&&actual.data().version===cabecera.version&&(actual.data().ciclo??'inicial')===(cabecera.ciclo??'inicial'))return completarRendimiento(actual.data() as ResultadoConciliacion)
  }
  const ref = collection(db, "cuentas", cuentaId, "conciliaciones", periodo, "versiones");
  const snap = await getDocs(ref);
  if (snap.empty) return null;
  const ms = (d: { guardadoEn?: { toMillis?: () => number } }) => d.guardadoEn?.toMillis?.() ?? 0;
  const docs = snap.docs.map((d) => d.data() as ResultadoConciliacion & { guardadoEn?: { toMillis?: () => number } });
  const activas=docs.filter(v=>(v.ciclo??"inicial")===(cabecera?.ciclo??"inicial"))
  if(!activas.length)throw Error("El historial del período no coincide con su versión activa.")
  activas.sort((a, b) => (b.version ?? 0) - (a.version ?? 0) || ms(b) - ms(a));
  return completarRendimiento(activas[0]);
}

/** Guarda una NUEVA versión — nunca sobrescribe una existente. */
export async function guardarNuevaVersionConciliacion(
  resultado: ResultadoConciliacion, base:number, borrador?:{uid:string,revision:string}
): Promise<number> {
  const ref=doc(db,"cuentas",resultado.cuentaId,"conciliaciones",resultado.periodo)
  const ultima=await obtenerUltimaConciliacion(resultado.cuentaId,resultado.periodo)
  if((ultima?.version??0)!==base)throw Error("Otra versión guardada. Revise los cambios antes de continuar.")
  return runTransaction(db,async tx=>{
    const cuenta=(await tx.get(doc(db,"cuentas",resultado.cuentaId))).data()
    if(!cuenta||cuenta.archivada)throw Error("La cuenta está archivada o no está disponible.")
    const antes=(await tx.get(ref)).data()
    const reinicio=antes?.archivada===true
    if((reinicio?0:antes?.version??base)!==base||base>0&&(resultado.ciclo??"inicial")!==(antes?.ciclo??"inicial"))
      throw Error("El período cambió. Revise la última versión antes de guardar.")
    const ciclo=!antes||reinicio?(resultado.ciclo??crypto.randomUUID()):(antes?.ciclo??"inicial")
    if(reinicio&&ciclo===(antes.ciclo??"inicial"))throw Error("La nueva carga necesita un historial independiente.")
    // La promoción a versión y el retiro del borrador son una sola operación.
    if(borrador){
      const d=doc(db,"usuarios",borrador.uid,"borradores",idBorrador(resultado.cuentaId,resultado.periodo,base?resultado.ciclo:undefined))
      const pendiente=(await tx.get(d)).data()
      if(pendiente?.revision!==borrador.revision||pendiente.base!==base)
        throw Error("El borrador cambió en otra sesión. Recargue y revise antes de guardar.")
      tx.delete(d)
    }
    const version=base+1
    const {estado,saldoPendiente,verificado=false,etapa="Elaboración",nota=""}=resultado
    if(verificado&&(etapa!=="Cerrada"||estado!=="CONCILIADA"||saldoPendiente!==0||resultado.pendientesLibro.length+resultado.pendientesExtracto.length))
      throw Error("Solo se puede verificar una conciliación en cero y sin pendientes.")
    const cerrada=antes?.verificado||ultima?.verificado||["Cerrada","Aprobada"].includes(antes?.etapa)||["Cerrada","Aprobada"].includes(ultima?.etapa??"")
    if(!reinicio&&cerrada&&(etapa!=="Devuelta"||verificado))throw Error("La conciliación está bloqueada. Un administrador debe reabrirla.")
    if(etapa==="Devuelta"&&(!cerrada||reinicio||!ultima))throw Error("La conciliación ya no está bloqueada.")
    const contenido=etapa==="Devuelta"?{...ultima,etapa,nota,verificado:false,verificadoPor:undefined,verificadoEn:undefined}:resultado
    const v=doc(collection(ref,"versiones"))
    if(reinicio)tx.set(doc(ref,"archivos",antes.ciclo??"inicial"),antes)
    tx.set(v,{...contenido,ciclo,version,guardadoEn:serverTimestamp()})
    tx.set(ref,{ciclo,archivada:false,conArchivos:reinicio||antes?.conArchivos===true,estado:contenido.estado,version,saldoPendiente:contenido.saldoPendiente,saldoLibro:contenido.saldoLibro,saldoExtracto:contenido.saldoExtracto,verificado,etapa,nota,actualizadoEn:serverTimestamp(),ultimaId:v.id},{merge:!reinicio})
    return version
  });
}

export async function historicoDeCuenta(cuentaId: string) {
  const snap = await getDocs(collection(db, "cuentas", cuentaId, "conciliaciones"));
  return snap.docs.filter(d=>!d.data().archivada).map((d) => ({ periodo: d.id, ...d.data() }));
}

/** "2026-08" -> "2026-07"; "2026-01" -> "2025-12". */
export function periodoAnterior(periodo: string): string {
  const [a, m] = periodo.split("-").map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, "0")}`;
}

export async function obtenerUsuario(uid: string): Promise<Usuario | null> {
  const snap = await getDoc(doc(db, "usuarios", uid));
  return snap.exists() ? (snap.data() as Usuario) : null;
}

export async function listarUsuarios(): Promise<Usuario[]> {
  const snap = await getDocs(collection(db, "usuarios"));
  return snap.docs.map((d) => d.data() as Usuario);
}

export async function guardarUsuario(usuario: Usuario): Promise<void> {
  await setDoc(doc(db, "usuarios", usuario.uid), usuario);
}

/** Cuentas visibles para un usuario: cualquier usuario activo ve todas. */
export async function cuentasVisiblesPara(_usuario: Usuario): Promise<Cuenta[]> {
  return listarCuentas();
}

export async function registrarTrazabilidad(evento: {
  uid: string;
  accion: string;
  cuentaId?: string;
  periodo?: string;
  detalle?: string;
}) {
  await addDoc(collection(db, "trazabilidad"), { ...evento, fecha: serverTimestamp() });
}


export async function borrarConciliacion(id:string,p:string,base?:ResultadoConciliacion,uid?:string,revision?:string|null){
 const ref=doc(db,"cuentas",id,"conciliaciones",p)
 await runTransaction(db,async tx=>{
   const actual=(await tx.get(ref)).data()
   if(actual?.verificado||["Cerrada","Aprobada"].includes(actual?.etapa))throw Error("Reabra la conciliación antes de archivarla.")
   if(!actual||actual.archivada||base&&(base.version!==actual.version||(base.ciclo??"inicial")!==(actual.ciclo??"inicial")))
     throw Error("La conciliación cambió. Revise la versión actual antes de eliminarla.")
   if(uid&&revision){
     const d=doc(db,"usuarios",uid,"borradores",idBorrador(id,p,base?.ciclo))
     if((await tx.get(d)).data()?.revision!==revision)throw Error("El borrador cambió. Revise antes de eliminar.")
     tx.delete(d)
   }
   tx.set(ref,{archivada:true},{merge:true})
 })
}
export const borrarCuenta=(id:string)=>updateDoc(doc(db,"cuentas",id),{archivada:true})
export async function papelera(){
 const filas:{nombre:string,restaurar:()=>Promise<void>}[]=[]
 for(const c of (await getDocs(collection(db,"cuentas"))).docs){
 if(c.data().archivada)filas.push({nombre:c.data().enlace,restaurar:()=>updateDoc(c.ref,{archivada:false})})
 else for(const p of (await getDocs(collection(c.ref,"conciliaciones"))).docs){
   const cab=p.data()
   const agregar=(datos:typeof cab,anterior:boolean)=>{
     const nombre=c.data().enlace+" · "+p.id+" · v"+datos.version+" · "+(datos.ciclo??"inicial").slice(0,8)
     filas.push({nombre,restaurar:()=>runTransaction(db,async tx=>{
       const actual=(await tx.get(p.ref)).data()
       if(!actual?.archivada)throw Error("Ya hay una conciliación activa. Envíela primero a la papelera para recuperar la anterior.")
       if(actual.ciclo!==cab.ciclo||actual.version!==cab.version)throw Error("El período cambió. Actualice la papelera.")
       if(anterior)tx.set(doc(p.ref,"archivos",actual.ciclo??"inicial"),actual)
       tx.set(p.ref,{...datos,archivada:false,...(anterior?{conArchivos:true}:{})})
     })})
   }
   if(cab.archivada)agregar(cab,false)
   if(cab.conArchivos)for(const a of (await getDocs(collection(p.ref,"archivos"))).docs)
     if(a.id!==(cab.ciclo??"inicial"))agregar(a.data(),true)
 }
 }
 return filas
}
export async function versiones(id:string,p:string){
 const cab=(await getDoc(doc(db,"cuentas",id,"conciliaciones",p))).data()
 if(cab?.archivada)return []
 return (await getDocs(collection(db,"cuentas",id,"conciliaciones",p,"versiones"))).docs.map(d=>d.data() as ResultadoConciliacion).filter(v=>(v.ciclo??"inicial")===(cab?.ciclo??"inicial")).sort((a,b)=>b.version-a.version)
}

export async function guardarCargaMasiva(r:ResultadoConciliacion){
  return guardarNuevaVersionConciliacion({...r,ciclo:crypto.randomUUID(),etapa:"Elaboración",verificado:false},0)
}

const refFirmas=()=>doc(db,"configuracion","firmantes")
export type ConfigFirmas={firmantes:Firmante[],revision:number}
export function observarFirmas(recibir:(config:ConfigFirmas)=>void,error:(e:Error)=>void){
 return onSnapshot(refFirmas(),{includeMetadataChanges:true},s=>{
   if(s.metadata.hasPendingWrites)return
   if(!s.exists()&&s.metadata.fromCache)return
   const config=s.data() as ConfigFirmas|undefined
   if(config&&(!Array.isArray(config.firmantes)||config.firmantes.length!==3||!Number.isInteger(config.revision))){
     error(Error("Configuración de firmas incompleta."));return
   }
   recibir(config??{firmantes:FIRMANTES_DEFECTO,revision:0})
 },error)
}
export async function guardarFirmas(filas:Firmante[],revision:number,uid:string){
 const firmantes=filas.map(f=>({nombre:f.nombre.trim(),rol:f.rol.trim()}))
 if(firmantes.length!==3||firmantes.some(f=>!f.rol||f.rol.length>100||f.nombre.length>100))
   throw Error("Complete los tres cargos. Cada campo admite hasta 100 caracteres.")
 const ref=refFirmas()
 await runTransaction(db,async tx=>{
   const actual=(await tx.get(ref)).data()
   if((actual?.revision??0)!==revision)throw Error("Otro usuario actualizó los firmantes. Cargue los datos vigentes antes de guardar.")
   tx.set(ref,{firmantes,revision:revision+1,uid,actualizadoEn:serverTimestamp()})
 })
}

export function prepararRecuperacion(base:ResultadoConciliacion,anterior:ResultadoConciliacion):ResultadoConciliacion{
 if(base.verificado||base.etapa==="Cerrada"||base.etapa==="Aprobada")throw Error("El administrador debe reabrir la conciliación.")
 if(base.cuentaId!==anterior.cuentaId||base.periodo!==anterior.periodo||
   (base.ciclo??"inicial")!==(anterior.ciclo??"inicial")||!(anterior.version<base.version))
   throw Error("Seleccione una versión anterior de esta conciliación.")
 const copia={...anterior} as ResultadoConciliacion & {guardadoEn?:unknown}
 delete copia.guardadoEn
 delete copia.verificadoPor
 delete copia.verificadoEn
 return {...copia,version:base.version,ciclo:base.ciclo??"inicial",verificado:false,etapa:"Elaboración",nota:"Recuperada desde la versión "+anterior.version}
}
