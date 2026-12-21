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
  getDocs,
  setDoc,
  addDoc,
  runTransaction, updateDoc,
  serverTimestamp,
  deleteField,
  where,
} from "firebase/firestore";
import { db } from "./config";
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
    if(actual.exists()&&actual.data().version===cabecera.version)return completarRendimiento(actual.data() as ResultadoConciliacion)
  }
  const ref = collection(db, "cuentas", cuentaId, "conciliaciones", periodo, "versiones");
  const snap = await getDocs(ref);
  if (snap.empty) return null;
  const ms = (d: { guardadoEn?: { toMillis?: () => number } }) => d.guardadoEn?.toMillis?.() ?? 0;
  const docs = snap.docs.map((d) => d.data() as ResultadoConciliacion & { guardadoEn?: { toMillis?: () => number } });
  docs.sort((a, b) => (b.version ?? 0) - (a.version ?? 0) || ms(b) - ms(a));
  return completarRendimiento(docs[0]);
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
    if(antes?.archivada)throw Error("Un administrador debe restaurar el período desde la papelera antes de guardar.")
    if((antes?.version??base)!==base)throw Error("Período modificado o archivado. Recargue.")
    // La promoción a versión y el retiro del borrador son una sola operación.
    if(borrador){
      const d=doc(db,"usuarios",borrador.uid,"borradores",resultado.cuentaId+"_"+resultado.periodo)
      const pendiente=(await tx.get(d)).data()
      if(pendiente?.revision!==borrador.revision||pendiente.base!==base)
        throw Error("El borrador cambió en otra sesión. Recargue y revise antes de guardar.")
      tx.delete(d)
    }
    const version=base+1
    const {estado,saldoPendiente,saldoLibro,saldoExtracto,verificado=false,etapa="Elaboración",nota=""}=resultado
    if(antes?.etapa==="Cerrada" && (etapa!=="Devuelta"||!nota.trim())) throw Error("Se requiere reapertura justificada")
    const v=doc(collection(ref,"versiones"))
    tx.set(v,{...resultado,version,guardadoEn:serverTimestamp()})
    tx.set(ref,{estado,version,saldoPendiente,saldoLibro,saldoExtracto,verificado,etapa,nota,actualizadoEn:serverTimestamp(),ultimaId:v.id},{merge:true})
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


export const borrarConciliacion=(id:string,p:string)=>updateDoc(doc(db,"cuentas",id,"conciliaciones",p),{archivada:true})
export const borrarCuenta=(id:string)=>updateDoc(doc(db,"cuentas",id),{archivada:true})
export async function papelera(){
 const filas:{nombre:string,restaurar:()=>Promise<void>}[]=[]
 for(const c of (await getDocs(collection(db,"cuentas"))).docs){
 if(c.data().archivada)filas.push({nombre:c.data().enlace,restaurar:()=>updateDoc(c.ref,{archivada:false})})
 else for(const p of (await getDocs(collection(c.ref,"conciliaciones"))).docs)if(p.data().archivada)filas.push({nombre:c.data().enlace+" "+p.id,restaurar:()=>updateDoc(p.ref,{archivada:false})})
 }
 return filas
}
export async function versiones(id:string,p:string){
 return (await getDocs(collection(db,"cuentas",id,"conciliaciones",p,"versiones"))).docs.map(d=>d.data() as ResultadoConciliacion).sort((a,b)=>b.version-a.version)
}

export async function periodoArchivado(id:string,p:string){
  return (await getDoc(doc(db,"cuentas",id,"conciliaciones",p))).data()?.archivada===true
}
