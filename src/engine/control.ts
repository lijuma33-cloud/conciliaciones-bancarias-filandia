import type {Movimiento,Cuenta,LibroNormalizado,ExtractoNormalizado,ResultadoConciliacion} from "../types/domain"
const tokens=(m:Movimiento)=>new Set((m.descripcion+" "+(m.detalle||"")+" "+(m.referencia||"")).normalize("NFD").toUpperCase().match(/[A-Z0-9]{4,}/g)||[])
export function comparar(a:Movimiento,b:Movimiento){
 const t=tokens(b), comunes=[...tokens(a)].filter(x=>t.has(x))
 const ref=comunes.some(x=>/\d{4}/.test(x))
 const dia=!!a.fecha && a.fecha===b.fecha
 return {puntos:(ref?10:0)+(dia?3:0)+Math.min(comunes.length,2), motivo:["Mismo signo y valor dentro de tolerancia",dia?"misma fecha":"",comunes.length?"coinciden "+comunes.join(", "):""].filter(Boolean).join(" · ")}
}
export function validar(c:Cuenta,p:string,l:LibroNormalizado,e:ExtractoNormalizado|null,prev:ResultadoConciliacion|null){
 const avisos:string[]=[]
 const num=(x:string)=>x.replace(/\D/g,"").replace(/^0+/,"")
 if(l.cuentaLibro&&e?.cuenta&&num(l.cuentaLibro).length>5&&num(e.cuenta).length>5&&num(l.cuentaLibro)!==num(e.cuenta))throw Error("El libro y el extracto tienen números de cuenta distintos.")
 if(l.cuentaLibro&&c.numeroCuenta&&num(l.cuentaLibro).length>5&&num(c.numeroCuenta).length>5&&num(c.numeroCuenta)!==num(l.cuentaLibro))throw Error("El libro corresponde a otra cuenta.")
 if(e){
 const mes=new Date(p+"-15").toLocaleString("es-CO",{month:"long",year:"numeric"}).replace(" de "," ")
 if(e.banco!==c.banco || (e.periodo && e.periodo!==p && e.periodo.toLowerCase()!==mes)) throw Error("Banco o período incorrecto")
 if(e.cuenta && c.numeroCuenta && num(e.cuenta)!==num(c.numeroCuenta)){
   const corto=c.numeroCuenta.replace(/\D/g,"")
   const numero=e.cuenta.replace(/\D/g,"")
   const previo=(c.banco==="Bancolombia"||c.banco==="Agrario")&&corto.length===4&&numero.slice(-5,-1)===corto
   if(!previo&&(![4,5].includes(corto.length)||!numero.endsWith(corto)))throw Error("Número de cuenta diferente")
   avisos.push("Solo coincide la terminación. Confirme el número completo del extracto.")
 }
 if(!e.cuenta||!c.numeroCuenta||!e.periodo) avisos.push("Confirme manualmente cuenta y período del extracto")
 }
 for(const [titulo,datos,fin,antes] of [["Libro",l,l.saldoFinal,prev?.saldoLibro],["Extracto",e,e?.saldoActual,prev?.saldoExtracto]] as const){
 if(!datos)continue
 const vistos=new Set<string>()
 let repetidos=0,suma=datos.saldoAnterior
 for(const m of datos.movimientos){
 const fecha=fechaOrigen(m.fecha||"",p)
 if(/^\d{4}-\d\d-/.test(fecha)&&!fecha.startsWith(p+"-"))throw Error(titulo+" con movimientos fuera del período")
 const k=JSON.stringify([m.fecha,m.valor,m.descripcion,m.detalle,m.referencia])
 if(vistos.has(k))repetidos++
 vistos.add(k);suma+=m.valor
 }
 if(!Number.isFinite(suma)||!Number.isFinite(fin)||Math.abs(suma-fin!)>0.01)throw Error(titulo+" no cuadra con sus movimientos")
 if(antes!=null&&Math.abs(datos.saldoAnterior-antes)>0.01)avisos.push(titulo+" con saldo inicial diferente al cierre anterior")
 if(repetidos)avisos.push(titulo+" con "+repetidos+" posibles duplicados")
 if(!datos.movimientos.length&&Math.round(datos.saldoAnterior*100)!==Math.round(fin!*100))throw Error(titulo+" sin movimientos con saldos diferentes")
 }
 return avisos
}
export function fechaOrigen(f:string,p:string){
 if(/^\d{5}$/.test(f)&&+f>30000&&+f<90000)return new Date((+f-25569)*86400000).toISOString().slice(0,10)
 const completa=f.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2}|\d{4})$/)
 if(completa)return completa[3].padStart(4,"20")+"-"+completa[2].padStart(2,"0")+"-"+completa[1].padStart(2,"0")
 const m=f.replace("-","/").match(/^(\d{1,2})(?:\/(\d{1,2}))?$/)
 return m?p.slice(0,5)+(m[2]?.padStart(2,"0")||p.slice(5))+"-"+m[1].padStart(2,"0"):f
}
export async function huella(file:File){
 const hash=await crypto.subtle.digest("SHA-256",await file.arrayBuffer())
 return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("")
}
