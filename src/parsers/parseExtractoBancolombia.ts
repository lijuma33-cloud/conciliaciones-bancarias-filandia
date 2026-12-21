import {verificarSinMovimientos} from "./sinMovimientos"
import {esAbonoIntereses} from "../engine/cierre"
// ══════════════════════════════════════════════════════════════════
// Extracto Bancolombia (.xlsx). Antes se leía por número de fila fijo
// (validado solo contra 1 archivo de muestra) — se detectó con 5
// extractos reales distintos (cuenta 6900009573, enero-mayo 2026) que
// la fila real queda desplazada según el archivo (p. ej. una fila de
// más/de menos antes del bloque "Resumen:"), lo que hacía que cliente,
// saldo anterior/actual e intereses se leyeran de celdas vacías y
// dieran $0 o "" en silencio. Ahora se ubican las filas BUSCANDO sus
// títulos ("CLIENTE", "DESDE", "SALDO ANTERIOR", "FECHA") en vez de
// contar filas — así no se rompe si un mes trae una fila de más o de
// menos en el encabezado.
//   fila "CLIENTE" (header) → fila siguiente, col A = cliente
//   fila "DESDE" (header)   → fila siguiente, col B = hasta, col D = cuenta
//   fila "SALDO ANTERIOR" (header) → fila siguiente:
//     col A=saldo_anterior, B=abonos, C=cargos, D=saldo_actual, G=intereses
//   fila "FECHA" (header de movimientos) → filas siguientes hasta "FIN ESTADO
//     DE CUENTA": col A=fecha, B=descripción, C=sucursal, E=valor, F=saldo
//
// PAGINACIÓN: Bancolombia pagina el extracto DENTRO de la misma hoja. Entre
// página y página repite los bloques "Información Cliente / Información
// General / Movimientos / FECHA...". Antes el lector cortaba en la primera
// fila vacía (inicio del bloque repetido) y perdía la 2.ª página en adelante.
// Ahora: se recorre toda la hoja hasta "FIN ESTADO DE CUENTA", se ignoran
// filas vacías y encabezados repetidos, y solo se aceptan como movimiento
// filas con fecha "d/m" (o "d/m/aaaa"). Las fechas de encabezado tipo
// "2026/09/30" NO se confunden con movimientos. Al final se valida que
// saldoAnterior + Σvalores = saldoActual y que el saldo del último
// movimiento = saldoActual; si no, se lanza error (nunca silencioso).
// ══════════════════════════════════════════════════════════════════
import * as XLSX from "xlsx";
import { parseMonto } from "../utils/normalizacion";
import type { ExtractoNormalizado, Movimiento } from "../types/domain";

function cell(ws: XLSX.WorkSheet, r: number, c: number): unknown {
  const addr = XLSX.utils.encode_cell({ r: r - 1, c: c - 1 });
  return ws[addr]?.v ?? null;
}

/** Fila (1-index) donde la columna A tiene exactamente ese texto, o null si no aparece. */
function buscarFila(ws: XLSX.WorkSheet, textoColA: string): number | null {
  const rango = XLSX.utils.decode_range(ws["!ref"] ?? "A1:A1");
  for (let r = rango.s.r + 1; r <= rango.e.r + 1; r++) {
    const v = String(cell(ws, r, 1) ?? "").trim();
    if (v === textoColA) return r;
  }
  return null;
}

const MESES = ["", "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio",
  "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

export function parseExtractoBancolombia(wb: XLSX.WorkBook): ExtractoNormalizado {
  const ws = wb.Sheets[wb.SheetNames[0]];

  const filaCliente = buscarFila(ws, "CLIENTE");
  const filaDesde = buscarFila(ws, "DESDE");
  const filaResumen = buscarFila(ws, "SALDO ANTERIOR");
  const filaMovs = buscarFila(ws, "FECHA");

  if (!filaCliente || !filaDesde || !filaResumen) {
    throw new Error(
      `No se encontró alguno de los encabezados esperados en el extracto Bancolombia ` +
      `(CLIENTE: ${filaCliente ?? "no encontrado"}, DESDE: ${filaDesde ?? "no encontrado"}, ` +
      `SALDO ANTERIOR: ${filaResumen ?? "no encontrado"}, FECHA: ${filaMovs ?? "no encontrado"}). ` +
      `Revisar manualmente el formato del archivo.`
    );
  }

  const cliente = String(cell(ws, filaCliente + 1, 1) ?? "").trim();
  const cuenta = String(cell(ws, filaDesde + 1, 4) ?? "").trim();

  const hastaRaw = String(cell(ws, filaDesde + 1, 2) ?? "").trim();
  let periodo = "";
  const mHasta = hastaRaw.match(/(\d{4})[/\-](\d{1,2})[/\-](\d{1,2})/);
  if (mHasta) periodo = `${MESES[+mHasta[2]] ?? mHasta[2]} ${mHasta[1]}`;

  const saldoAnterior = parseMonto(cell(ws, filaResumen + 1, 1));
  const saldoActual = parseMonto(cell(ws, filaResumen + 1, 4));
  const interesesResumen = parseMonto(cell(ws, filaResumen + 1, 7));

  const rango = XLSX.utils.decode_range(ws["!ref"] ?? "A1:A1");
  const ultimaFila = rango.e.r + 1;
  const reFechaMov = /^\d{1,2}[/\-]\d{1,2}([/\-]\d{2,4})?$/;

  const movimientos: Movimiento[] = [];
  let idx = 0;
  let finEncontrado = false;
  let ultimoSaldo: number | null = null;
  for (let r = (filaMovs??filaResumen+1) + 1; r <= ultimaFila; r++) {
    const fechaRaw = cell(ws, r, 1);
    const descRaw = cell(ws, r, 2);
    if (descRaw && /FIN\s+ESTADO/i.test(String(descRaw))) { finEncontrado = true; break; }
    if (fechaRaw === null || fechaRaw === "") continue; // fila vacía o sin fecha
    const fechaStr = String(fechaRaw).trim();
    // Ignora encabezados repetidos entre páginas (CLIENTE, DESDE, 2026/09/30, FECHA...)
    if (typeof fechaRaw !== "number" && !reFechaMov.test(fechaStr)) continue;

    const descripcion = String(descRaw ?? "").trim();
    const valor = parseMonto(cell(ws, r, 5));
    const saldo = parseMonto(cell(ws, r, 6));
    ultimoSaldo = saldo;
    movimientos.push({
      id: `E${idx++}`,
      fecha: fechaStr,
      descripcion,
      valor,
      saldo,
      matched: false,
      origen: "extracto",
    });
  }

  // ── Validaciones de integridad (nunca perder movimientos en silencio) ──
  if(!movimientos.length){
    const totales=[2,3,7].map(c=>cell(ws,filaResumen+1,c)).filter(t=>t!=null&&String(t).trim()!=="")
    const declarado=Object.entries(ws).some(([key,v])=>!key.startsWith("!")&&/SIN MOVIMIENTOS|NO REGISTRA MOVIMIENTOS/i.test(String(v.v)))
    const sospechosa=Object.keys(ws).some(k=>/^E\d+$/.test(k)&&Number(k.slice(1))>(filaMovs??filaResumen+1)&&/\d/.test(String(ws[k].v)))
    verificarSinMovimientos(cell(ws,filaResumen+1,1),cell(ws,filaResumen+1,4),totales,
      sospechosa||(!declarado&&(!finEncontrado||totales.length<2)))
  }else if (!finEncontrado||!filaMovs) {
    throw new Error(
      `Extracto Bancolombia: no se encontró la fila "FIN ESTADO DE CUENTA"; ` +
      `el archivo puede estar truncado. Movimientos leídos: ${movimientos.length}.`
    );
  }
  const suma = movimientos.reduce((a, m) => a + m.valor, 0);
  const calculado = saldoAnterior + suma;
  if (Math.abs(calculado - saldoActual) > 1) {
    throw new Error(
      `Extracto Bancolombia no cuadra: saldo anterior (${saldoAnterior}) + movimientos ` +
      `(${suma.toFixed(2)}, ${movimientos.length} filas) = ${calculado.toFixed(2)}, ` +
      `pero el saldo actual del resumen es ${saldoActual}. Posible movimiento no leído o mal signado.`
    );
  }
  if (ultimoSaldo !== null && Math.abs(ultimoSaldo - saldoActual) > 1) {
    throw new Error(
      `Extracto Bancolombia: el saldo del último movimiento (${ultimoSaldo}) ` +
      `no coincide con el saldo actual del resumen (${saldoActual}).`
    );
  }

  return {
    banco: "Bancolombia",
    cliente,
    cuenta,
    periodo,
    saldoAnterior,
    saldoActual,
    interesesResumen,
    intereses: movimientos.filter(esAbonoIntereses).reduce((s,m)=>s+Math.round(m.valor*100),0)/100 || interesesResumen,
    movimientos,
  };
}
