import {parseMonto} from "../utils/normalizacion"

// Un archivo vacío o una celda ilegible no prueban que el mes no tuvo actividad.
export function saldoLegible(valor:unknown){
  if(typeof valor==="number"&&Number.isFinite(valor))return valor
  const texto=String(valor??"").trim().replace(/^\$\s*/,"")
  if(!/^-?(?:\d+(?:[.,]\d+)*|[.,]\d{1,2})$/.test(texto))
    throw Error("No se puede verificar el saldo del período sin movimientos.")
  return parseMonto(texto)
}
export function verificarSinMovimientos(inicio:unknown,fin:unknown,totales:unknown[]=[],filasDudosas=false){
  const saldo=saldoLegible(inicio)
  if(filasDudosas||Math.round(saldo*100)!==Math.round(saldoLegible(fin)*100)||
     totales.some(t=>saldoLegible(t)!==0)){
    throw Error("No se puede confirmar un mes sin movimientos. Revise los saldos, los totales y las filas del archivo.")
  }
  return saldo
}
