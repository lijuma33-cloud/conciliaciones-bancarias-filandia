import type {Cuenta} from "../types/domain"

export function ultimoMesVencido(hoy=new Date()){
 const mes=new Date(hoy.getFullYear(),hoy.getMonth()-1,1)
 return mes.getFullYear()+"-"+String(mes.getMonth()+1).padStart(2,"0")
}

// Las cuentas creadas anteriormente recibían la marca de migración incluso
// cuando se indicó expresamente su primer período de conciliación.
export function requiereCarga(c:Pick<Cuenta,"periodoInicio"|"saldoInicialPendiente"|"historicoMigrado">,conRegistros:boolean,corte:string){
 if(conRegistros||!c.saldoInicialPendiente)return false
 if(c.periodoInicio&&c.periodoInicio>corte)return false
 return !c.periodoInicio||!!c.historicoMigrado
}
