import {verificarSinMovimientos} from "./sinMovimientos"
import * as mammoth from "mammoth/mammoth.browser";
import * as XLSX from "xlsx";
import { parseMonto } from "../utils/normalizacion";
import type { ExtractoNormalizado, Movimiento } from "../types/domain";

interface AdvertenciaParseo {
  mensaje: string;
}

export interface ResultadoParseoAgrario {
  extracto: ExtractoNormalizado;
  advertencias: AdvertenciaParseo[];
}

/**
 * Punto de entrada: el banco ahora entrega el extracto en Excel (.xls/.xlsx),
 * pero se conserva el lector de .docx para meses anteriores.
 * Se decide por la extensión del archivo (no por cuenta.formatoExtracto).
 */
export async function parseExtractoAgrario(file: File): Promise<ResultadoParseoAgrario> {
  const nombre = file.name.toLowerCase();
  if (nombre.endsWith(".xls") || nombre.endsWith(".xlsx")) {
    return parseExtractoAgrarioXls(file);
  }
  return parseExtractoAgrarioDocx(file);
}

async function parseExtractoAgrarioDocx(file: File): Promise<ResultadoParseoAgrario> {
  const buffer = await file.arrayBuffer();
  const { value: html } = await mammoth.convertToHtml({ arrayBuffer: buffer });

  const doc = new DOMParser().parseFromString(html, "text/html");
  const tablas = Array.from(doc.querySelectorAll("table"));
  const advertencias: AdvertenciaParseo[] = [];

  const parrafosTexto = Array.from(doc.querySelectorAll("p"))
    .map((p) => (p.textContent ?? "").replace(/\u00a0/g, " ").trim())
    .filter(Boolean);

  const textoPlano = parrafosTexto.join("\n");
  const cuenta=numeroAgrario(textoPlano);

  // 1. Período
  const periodo = extraerPeriodo(textoPlano);

  // 2. Ubicar la tabla de movimientos (requiere columnas típicas de Extracto Agrario)


  const tablasMovimientos = tablas.filter((tabla) => {
    const filas = filasDeTabla(tabla);
    return filas.some((fila) => esFilaMovimiento(fila));
  });

  if (!tablasMovimientos.length) {
    const texto=normalizarTexto(textoPlano)
    const anterior=texto.match(/SALDO\s+ANTERIOR[\s:$]*([-\d.,]+)/)?.[1]
    const final=texto.match(/SALDO\s+(?:ACTUAL|FINAL)[\s:$]*([-\d.,]+)/)?.[1]
    const declarado=/SIN MOVIMIENTOS|NO (?:PRESENTA|REGISTRA|HUBO) MOVIMIENTOS/.test(texto)
    const tieneCabecera=tablas.some(t=>filasDeTabla(t).some(f=>f.some(v=>normalizarTexto(v)==="DIA")&&f.some(v=>normalizarTexto(v)==="VALOR")))
    if(declarado||tieneCabecera){
      const dudosas=tablas.some(t=>filasDeTabla(t).some(f=>/^\d{1,2}(?:\/\d{1,2})?$/.test(f[0]?.trim())&&f.length>=5))
      const totales=Array.from(texto.matchAll(/(?:INTERESES|TOTAL (?:ABONOS|CARGOS|CREDITOS|DEBITOS))[\s:$]*([-\d.,]+)/g),m=>m[1])
      const saldo=verificarSinMovimientos(anterior,final,totales,dudosas)
      return {extracto:{banco:"Agrario",cliente:"",cuenta,periodo,saldoAnterior:saldo,saldoActual:saldo,intereses:0,movimientos:[]},advertencias}
    }
    throw new Error(
      "No se encontró una tabla de movimientos válida en el .docx. " +
        "Se requiere una tabla con columnas: Día, Descripción, Oficina, Valor y Saldo."
    );
  }

  // 3. Extraer Movimientos
  const movimientos: Movimiento[] = [];
  let idx = 0;

  for (const tabla of tablasMovimientos) {
    const filasMov = filasDeTabla(tabla);

    for (const fila of filasMov) {
      if (!esFilaMovimiento(fila)) continue;

      const [dia, descripcion, sucursal, valorStr, saldoStr] = fila;
      const valorAbsoluto = Math.abs(parseMonto(valorStr));
      const saldo = parseMonto(saldoStr);

      movimientos.push({
        id: `E${idx++}`,
        fecha: dia.trim(),
        descripcion: `${descripcion.trim()}${
          sucursal?.trim() ? " · " + sucursal.trim() : ""
        }`,
        valor: valorAbsoluto,
        saldo,
        matched: false,
        origen: "extracto",
      });
    }
  }

  if (!movimientos.length) {
    throw new Error("La tabla de movimientos no contiene filas válidas.");
  }

  // 4. Saldo Anterior Estricto (Matemática basada en el primer movimiento)
  const primerMovimiento = movimientos[0];
  const saldoAnteriorCalculado =
    primerMovimiento.saldo !== undefined
      ? primerMovimiento.saldo - primerMovimiento.valor
      : 0;

  const saldoAnteriorTexto = extraerSaldoAnteriorDelTexto(textoPlano);
  
  // Usar el calculado si el extraído del texto difiere o no existe
  const saldoAnterior =
    saldoAnteriorTexto !== null &&
    Math.abs(saldoAnteriorTexto - saldoAnteriorCalculado) < 1
      ? saldoAnteriorTexto
      : saldoAnteriorCalculado;

  // 5. Normalizar signos de movimientos según variación de saldo
  let anterior = saldoAnterior;

  for (const movimiento of movimientos) {
    const saldoActualFila = movimiento.saldo ?? 0;
    const delta = saldoActualFila - anterior;
    const valorAbsoluto = Math.abs(movimiento.valor);

    if (Math.abs(delta) > 0.005) {
      movimiento.valor = Math.abs(delta);
      if (delta < 0) movimiento.valor *= -1;
    } else {
      movimiento.valor = valorAbsoluto;
    }

    anterior = saldoActualFila;
  }

  const saldoActualPorUltimoMov =
    movimientos[movimientos.length - 1].saldo ?? saldoAnterior;

  // 6. Cálculo Estricto de Intereses basado exclusivamente en Filas de Movimientos
  const interesesCalculados = movimientos
    .filter((m) => {
      const desc = normalizarTexto(m.descripcion);
      return (
        /\bINTERES(?:ES)?\b/.test(desc) &&
        !/SALDO\s+PROMEDIO/.test(desc)
      );
    })
    .reduce((total, m) => total + Math.abs(m.valor), 0);

  // Redondeo exacto a 2 decimales para evitar descalce por flotantes
  const interesesFinales = Math.round(interesesCalculados * 100) / 100;

  // 7. Cuadre general
  const sumaMovimientos = movimientos.reduce((s, m) => s + m.valor, 0);
  const saldoCalculado = saldoAnterior + sumaMovimientos;
  const diferenciaCuadre = saldoCalculado - saldoActualPorUltimoMov;

  if (Math.abs(diferenciaCuadre) > 1) {
    advertencias.push({
      mensaje:
        `Alerta de cuadre: saldo anterior (${saldoAnterior}) + suma de movimientos ` +
        `(${sumaMovimientos}) = ${saldoCalculado}, pero el último saldo es ${saldoActualPorUltimoMov}.`,
    });
  }

  return {
    extracto: {
      banco: "Agrario",
      cliente: "",
      cuenta,
      periodo,
      saldoAnterior,
      saldoActual: saldoActualPorUltimoMov,
      intereses: interesesFinales,
      movimientos,
    },
    advertencias,
  };
}

export function numeroAgrario(texto:string){
  const cabecera=normalizarTexto(texto).split(/RESUMEN DE MOVIMIENTO|DESCRIPCION DE LA TRANSACCION/)[0]
  const directo=cabecera.match(/(?:NUMERO DE CUENTA|N[°ºO.]?\s*CUENTA|CUENTA (?:DE )?AHORROS?)\s*[:#.-]?\s*(\d[\d -]{6,20}\d)\b/)
  if(directo)return directo[1].replace(/\D/g,"")
  const numeros=new Set(cabecera.match(/\b\d{12}\b/g)??[])
  return numeros.size===1&&cabecera.includes("NUMERO DE CUENTA")?[...numeros][0]:""
}

function normalizarTexto(texto: string): string {
  if (!texto) return "";
  return texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .trim();
}

function filasDeTabla(tabla: HTMLTableElement): string[][] {
  return Array.from(tabla.querySelectorAll("tr")).map((tr) =>
    Array.from(tr.querySelectorAll("td, th")).map((td) => td.textContent ?? "")
  );
}

function esFilaMovimiento(fila: string[]): boolean {
  if (fila.length < 5) return false;

  const dia = fila[0]?.trim() ?? "";
  const descripcion = fila[1]?.trim() ?? "";
  const valor = fila[3]?.trim() ?? "";
  const saldo = fila[4]?.trim() ?? "";

  if (!/^\d{1,2}$/.test(dia)) return false;
  if (!descripcion) return false;
  if (!/^[\d.,-]+$/.test(valor)) return false;
  if (!/^[\d.,-]+$/.test(saldo)) return false;

  return true;
}

function extraerSaldoAnteriorDelTexto(texto: string): number | null {
  const match = texto.match(/SALDO\s*ANTERIOR[^\d]*([\d.]+,\d{2})/i);
  return match ? parseMonto(match[1]) : null;
}

function extraerPeriodo(texto: string): string | undefined {
  const meses: Record<string, string> = {
    ENERO: "01",
    FEBRERO: "02",
    MARZO: "03",
    ABRIL: "04",
    MAYO: "05",
    JUNIO: "06",
    JULIO: "07",
    AGOSTO: "08",
    SEPTIEMBRE: "09",
    SETIEMBRE: "09",
    OCTUBRE: "10",
    NOVIEMBRE: "11",
    DICIEMBRE: "12",
  };

  const normalizado = texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();

  const match = normalizado.match(
    /\b(ENERO|FEBRERO|MARZO|ABRIL|MAYO|JUNIO|JULIO|AGOSTO|SEPTIEMBRE|SETIEMBRE|OCTUBRE|NOVIEMBRE|DICIEMBRE)\s*(\t|\s)*(20\d{2})\b/
  );

  if (!match) return undefined;

  return `${match[3]}-${meses[match[1]]}`;
}

// ══════════════════════════════════════════════════════════════════
// Extracto Agrario en Excel (.xls / .xlsx) — hoja "ReportAccountExtractExcel"
// Los valores vienen como TEXTO en formato colombiano ("-7.841.591,00 ").
// Las filas se ubican por sus títulos, no por número de fila fijo.
// ══════════════════════════════════════════════════════════════════

const MESES_ES: Record<string, string> = {
  ENERO: "01", FEBRERO: "02", MARZO: "03", ABRIL: "04", MAYO: "05", JUNIO: "06",
  JULIO: "07", AGOSTO: "08", SEPTIEMBRE: "09", SETIEMBRE: "09", OCTUBRE: "10",
  NOVIEMBRE: "11", DICIEMBRE: "12",
};

function celdaTexto(v: unknown): string {
  return v == null ? "" : String(v).replace(/\u00a0/g, " ").trim();
}

/** Valor de la primera celda no vacía a la derecha de la celda cuyo texto == etiqueta. */
function valorTrasEtiqueta(fila: unknown[], etiqueta: string): string | null {
  for (let c = 0; c < fila.length; c++) {
    if (normalizarTexto(celdaTexto(fila[c])) === etiqueta) {
      for (let k = c + 1; k < fila.length; k++) {
        const t = celdaTexto(fila[k]);
        if (t) return t;
      }
    }
  }
  return null;
}

async function parseExtractoAgrarioXls(file: File): Promise<ResultadoParseoAgrario> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const ws = wb.Sheets[wb.SheetNames[0]];
  if (!ws) throw new Error("El archivo Excel no contiene hojas.");

  const filas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: "", raw: true });
  const advertencias: AdvertenciaParseo[] = [];

  const cuenta=numeroAgrario(filas.slice(0,15).map(f=>f.filter(Boolean).join(" | ")).join("\n"))
  // 1. Fila de títulos de movimientos (DIA / DESCRIPCION / OFICINA / DOCUMENTO / VALOR / SALDO)
  let filaHeader = -1;
  const col = { dia: -1, desc: -1, oficina: -1, valor: -1, saldo: -1 };
  for (let r = 0; r < filas.length; r++) {
    const t = filas[r].map((x) => normalizarTexto(celdaTexto(x)));
    const iDia = t.indexOf("DIA");
    const iValor = t.indexOf("VALOR");
    const iSaldo = t.lastIndexOf("SALDO");
    if (iDia >= 0 && iValor >= 0 && iSaldo > iValor) {
      filaHeader = r;
      col.dia = iDia;
      col.desc = t.findIndex((x) => x.startsWith("DESCRIPCION"));
      col.oficina = t.indexOf("OFICINA");
      col.valor = iValor;
      col.saldo = iSaldo;
      break;
    }
  }
  const declarado=filas.some(f=>f.some(v=>/SIN MOVIMIENTOS|NO (?:PRESENTA|REGISTRA|HUBO) MOVIMIENTOS/.test(normalizarTexto(celdaTexto(v)))))
  if(filaHeader<0&&declarado)filaHeader=filas.length
  if (filaHeader < 0 || (col.desc < 0&&!declarado)) {
    throw new Error(
      "No se encontró la fila de títulos de movimientos (DIA, DESCRIPCION DE LA TRANSACCION, VALOR, SALDO) en el Excel."
    );
  }

  // 2. Encabezado y resumen (solo filas ANTES de los movimientos)
  let mesTxt: string | null = null;
  let anioTxt: string | null = null;
  let saldoAnteriorResumen: number | null = null;
  let saldoActualResumen: number | null = null;
  let interesesResumen: number | null = null;

  for (let r = 0; r < filaHeader; r++) {
    const f = filas[r];
    mesTxt ??= valorTrasEtiqueta(f, "MES");
    anioTxt ??= valorTrasEtiqueta(f, "ANO");
    const sa = valorTrasEtiqueta(f, "SALDO ANTERIOR");
    if (sa !== null && saldoAnteriorResumen === null) saldoAnteriorResumen = parseMonto(sa);
    const sc = valorTrasEtiqueta(f, "SALDO ACTUAL");
    if (sc !== null && saldoActualResumen === null) saldoActualResumen = parseMonto(sc);
    const it = valorTrasEtiqueta(f, "INTERESES");
    if (it !== null && interesesResumen === null) interesesResumen = parseMonto(it);
  }

  let periodo: string | undefined;
  if (mesTxt && anioTxt) {
    const m = MESES_ES[normalizarTexto(mesTxt)];
    const a = anioTxt.match(/20\d{2}/)?.[0];
    if (m && a) periodo = `${a}-${m}`;
  }
  if (!periodo) {
    advertencias.push({ mensaje: "No se pudo determinar el período (MES / AÑO) del encabezado del extracto." });
  }

  // 3. Movimientos
  const movimientos: Movimiento[] = [];
  let idx = 0;
  for (let r = filaHeader + 1; r < filas.length; r++) {
    const f = filas[r];
    const dia = celdaTexto(f[col.dia]);
    const descripcion = celdaTexto(f[col.desc]);
    const valorTxt = celdaTexto(f[col.valor]);
    const saldoTxt = celdaTexto(f[col.saldo]);
    // El Excel actual trae el día como "DD/MM" (ej. "01/04"); el formato viejo traía solo "DD".
    if (!/^\d{1,2}(\/\d{1,2})?$/.test(dia) || !descripcion || !valorTxt || !saldoTxt) continue;

    const sucursal = col.oficina >= 0 ? celdaTexto(f[col.oficina]) : "";
    movimientos.push({
      id: `E${idx++}`,
      fecha: dia.split("/")[0],
      descripcion: `${descripcion}${sucursal ? " · " + sucursal : ""}`,
      valor: parseMonto(f[col.valor]), // ya trae signo (cargos negativos)
      saldo: parseMonto(f[col.saldo]),
      matched: false,
      origen: "extracto",
    });
  }

  if(!movimientos.length){
    const buscar=(etiqueta:string)=>filas.slice(0,filaHeader).map(f=>valorTrasEtiqueta(f,etiqueta)).find(v=>v!==null)
    const totales=["INTERESES","TOTAL ABONOS","TOTAL CARGOS","TOTAL DEBITOS","TOTAL CREDITOS"].map(buscar).filter(t=>t!=null)
    const dudosas=filas.slice(filaHeader+1).some(f=>/\d/.test(celdaTexto(f[col.dia]))||parseMonto(f[col.valor])!==0)
    verificarSinMovimientos(buscar("SALDO ANTERIOR"),buscar("SALDO ACTUAL"),totales,dudosas)
  }

  // 4. Saldos
  const primero = movimientos[0];
  const saldoAnteriorCalc = primero ? (primero.saldo ?? 0) - primero.valor : 0;
  const saldoAnterior = saldoAnteriorResumen ?? saldoAnteriorCalc;
  if (saldoAnteriorResumen !== null && primero && Math.abs(saldoAnteriorResumen - saldoAnteriorCalc) > 0.01) {
    advertencias.push({
      mensaje: `Saldo anterior del resumen (${saldoAnteriorResumen}) no coincide con el deducido del primer movimiento (${saldoAnteriorCalc}).`,
    });
  }

  // 5. Verificar signo/valor de cada fila contra la variación del saldo
  let anterior = saldoAnterior;
  let corregidas = 0;
  for (const m of movimientos) {
    const delta = Math.round(((m.saldo ?? 0) - anterior) * 100) / 100;
    if (Math.abs(delta - m.valor) > 0.01) {
      m.valor = delta;
      corregidas++;
    }
    anterior = m.saldo ?? anterior;
  }
  if (corregidas) {
    advertencias.push({
      mensaje: `${corregidas} movimiento(s) tenían un valor que no coincidía con la variación del saldo; se ajustaron según el saldo del extracto.`,
    });
  }

  const saldoActual = movimientos.length ? movimientos[movimientos.length - 1].saldo ?? saldoAnterior : saldoAnterior;
  if (saldoActualResumen !== null && Math.abs(saldoActualResumen - saldoActual) > 0.01) {
    advertencias.push({
      mensaje: `Saldo actual del resumen (${saldoActualResumen}) no coincide con el último saldo de movimientos (${saldoActual}).`,
    });
  }

  // 6. Intereses: suma de filas de movimiento (misma regla que el lector .docx)
  const intereses =
    Math.round(
      movimientos
        .filter((m) => /\bINTERES(?:ES)?\b/.test(normalizarTexto(m.descripcion)) && !/SALDO\s+PROMEDIO/.test(normalizarTexto(m.descripcion)))
        .reduce((t, m) => t + Math.abs(m.valor), 0) * 100
    ) / 100;
  if (interesesResumen !== null && Math.abs(interesesResumen - intereses) > 0.01) {
    advertencias.push({
      mensaje: `Intereses del resumen (${interesesResumen}) difieren de la suma de movimientos de intereses (${intereses}).`,
    });
  }

  // 7. Cuadre general
  const suma = movimientos.reduce((s, m) => s + m.valor, 0);
  if (Math.abs(saldoAnterior + suma - saldoActual) > 1) {
    advertencias.push({
      mensaje: `Alerta de cuadre: saldo anterior (${saldoAnterior}) + movimientos (${suma}) ≠ saldo actual (${saldoActual}).`,
    });
  }

  return {
    extracto: {
      banco: "Agrario",
      cliente: "",
      cuenta,
      periodo,
      saldoAnterior,
      saldoActual,
      intereses,
      movimientos,
    },
    advertencias,
  };
}
