import {verificarSinMovimientos} from "./sinMovimientos"
/**
 * Parser extracto Davivienda "ARCHIVO_EXTRACTOS" (cuenta de ahorros DAMAS, TXT).
 * Archivo ÚNICO para Davivienda: exporta leerTxtLatin1 y parseExtractoDavivienda (los que importa PaginaCuenta.tsx).
 * Formatos soportados (detección automática por forma de las filas):
 *   A) 'ahorros DAMAS' (0435): columnas Débito/Crédito separadas, fila "DD MM Oficina Descripción Doc $deb $cre".
 *   B) 'ahorros H.02' (4955): fila "DD MM  $ valor(+|-)  Doc  Descripción  Oficina", resumen Más Créditos/Menos Débitos.
 * Formato 8371-4 (ancho fijo): pendiente de agregar.
 * Validado: 0435 sept/2026 (127 mov.) y 4955 oct/2026 (36 mov.; créditos, débitos y saldo cuadran al centavo).
 *
 * Particularidades del formato: fecha "DD MM" sin año (sale de "INFORME DEL MES: SEPTIEMBRE /2026"),
 * valores "$ 1,234.00" (coma = miles, punto = decimal), columnas Débito/Crédito separadas sin saldo,
 * descripción que continúa en líneas siguientes, saltos de página con encabezado repetido, y
 * secciones de franquicias después de la línea TOTAL (se ignoran).
 */
import type { ExtractoNormalizado, Movimiento } from "../types/domain";

const MESES = ["ENERO","FEBRERO","MARZO","ABRIL","MAYO","JUNIO","JULIO","AGOSTO","SEPTIEMBRE","OCTUBRE","NOVIEMBRE","DICIEMBRE"];
const round2 = (n: number) => Math.round(n * 100) / 100;

/** "$ 1,234.50" | "$1,234.50+" -> 1234.5 (normaliza también el signo menos Unicode U+2212) */
function montoUS(s: string): number {
  const n = parseFloat(s.replace(/[\u2212\u2013\u2014]/g, "-").replace(/[$\s+,]/g, ""));
  if (Number.isNaN(n)) throw new Error(`Monto ilegible: "${s}"`);
  return n;
}

/** ¿Es el formato de ahorros (con "INFORME DEL MES: MES /AÑO" y "Saldo Anterior")? */
export function esFormatoAhorros(texto: string): boolean {
  return /INFORME DEL MES:\s*[A-Za-z]+\s*\/\s*\d{4}/i.test(texto) && /Saldo Anterior/i.test(texto);
}

function validarMesSinActividad(texto:string,lineas:string[],saldoAnterior:number,saldoActual:number,totalCre:number|null,totalDeb:number|null){
    const cre=texto.match(/M.s\s+Cr.ditos\s+(\$?\s*[\d,]+\.\d{2})/i)
    const deb=texto.match(/Menos\s+D.bitos\s+(\$?\s*[\d,]+\.\d{2})/i)
    const importes=[totalCre,totalDeb,cre&&montoUS(cre[1]),deb&&montoUS(deb[1])].filter(x=>x!=null)
    const declarado=/sin\s+movimientos|no\s+(?:registra|presenta|hubo)\s+movimientos/i.test(texto)
    verificarSinMovimientos(saldoAnterior,saldoActual,importes,
      (!declarado&&!((totalCre!=null&&totalDeb!=null)||(cre&&deb)))||lineas.some(l=>/^\s*\d{2}\s+\d{2}\s+/.test(l)))
}

function parseAhorros(texto: string): { extracto: ExtractoNormalizado; advertencias: string[] } {
  const adv: string[] = [];
  const lineas = texto.replace(/\r/g, "").replace(/\f/g, "\n").split("\n");

  const cuenta = (texto.match(/\b(\d{4}\s\d{4}\s\d{4})\b/) ?? [])[1] ?? "";
  const cliente = (texto.match(/Apreciado Cliente\s+([^\n]+)/i) ?? [])[1]?.trim() ?? "";
  const per = texto.match(/INFORME DEL MES:\s*([A-Za-z]+)\s*\/\s*(\d{4})/i);
  if (!per) throw new Error("No se encontró 'INFORME DEL MES: MES /AÑO'.");
  const mesIdx = MESES.indexOf(per[1].toUpperCase());
  if (mesIdx < 0) throw new Error(`Mes no reconocido: ${per[1]}`);
  const anio = Number(per[2]);

  const campo = (re: RegExp, nombre: string) => {
    const m = texto.match(re);
    if (!m) throw new Error(`No se encontró ${nombre} en el resumen.`);
    return montoUS(m[1]);
  };
  const saldoAnterior = campo(/Saldo Anterior\s+(\$?\s*[\d,]+\.\d{2})/i, "Saldo Anterior");
  const saldoActual   = campo(/Nuevo Saldo\s+(\$?\s*[\d,]+\.\d{2})/i, "Nuevo Saldo");

  const RX = /^\s*(\d{2})\s+(\d{2})\s+(\d{4})\s+(.*?)\s+(\d{6,8})\s+\$\s*([\d,]+\.\d{2})\s+\$\s*([\d,]+\.\d{2})\s*$/;
  const RX_INICIO = /^\s*\d{2}\s+\d{2}\s+\d{4}\s/;
  const RX_TOTAL = /^\s*TOTAL\s+\$\s*([\d,]+\.\d{2})\s+\$\s*([\d,]+\.\d{2})/;
  const RX_RUIDO = /^(Fecha|D.a\s+Mes|CUENTA DE|DAMAS|\d{4}\s\d{4}\s\d{4}|Banco Davivienda|H\.\d+)/i;

  const movimientos: Movimiento[] = [];
  let totalDeb: number | null = null, totalCre: number | null = null;
  let ultimo: Movimiento | null = null;
  let sumDeb = 0, sumCre = 0, intereses = 0, blancos = 0;

  for (const l of lineas) {
    if (!l.trim()) { blancos++; continue; }
    if (blancos >= 4) ultimo = null; // bloque largo de líneas en blanco = fin de hoja: lo que sigue es pie legal, no continuación
    blancos = 0;
    const t = RX_TOTAL.exec(l);
    if (t) { totalDeb = montoUS(t[1]); totalCre = montoUS(t[2]); break; } // lo que sigue son franquicias
    const m = RX.exec(l);
    if (m) {
      const deb = montoUS(m[6]), cre = montoUS(m[7]);
      sumDeb += deb; sumCre += cre;
      ultimo = {
        id: `ext-${movimientos.length + 1}`,
        fecha: `${anio}-${m[2]}-${m[1]}`,
        descripcion: m[4].replace(/\s+/g, " ").trim(),
        detalle: `Doc ${m[5]} · Of. ${m[3]}`,
        valor: round2(cre - deb),   // + entra al banco, − sale del banco
        matched: false,
        origen: "extracto",
      };
      movimientos.push(ultimo);
      continue;
    }
    if (RX_INICIO.test(l)) { adv.push(`Línea con fecha NO interpretada: ${l.trim()}`); ultimo = null; continue; }
    const c = l.trim();
    const sangria = l.length - l.trimStart().length;
    if (ultimo && sangria >= 30 && !RX_RUIDO.test(c)) ultimo.descripcion = `${ultimo.descripcion} ${c}`.replace(/\s+/g, " ");
  }
  if(!movimientos.length) validarMesSinActividad(texto,lineas,saldoAnterior,saldoActual,totalCre,totalDeb)

  // Intereses del período: créditos "Ganancia Intereses..." / rendimientos
  for (const mv of movimientos) if (mv.valor > 0 && /intereses|rendimiento/i.test(mv.descripcion)) intereses += mv.valor;

  sumDeb = round2(sumDeb); sumCre = round2(sumCre);
  if (totalDeb !== null && sumDeb !== totalDeb) adv.push(`Débitos leídos ${sumDeb} ≠ TOTAL del extracto ${totalDeb}`);
  if (totalCre !== null && sumCre !== totalCre) adv.push(`Créditos leídos ${sumCre} ≠ TOTAL del extracto ${totalCre}`);
  if (round2(saldoAnterior + sumCre - sumDeb) !== saldoActual) adv.push("Saldo anterior + créditos − débitos ≠ Nuevo saldo");

  return {
    extracto: {
      banco: "Davivienda", cliente, cuenta,
      periodo: `${anio}-${String(mesIdx + 1).padStart(2, "0")}`,
      saldoAnterior, saldoActual, intereses: round2(intereses), movimientos,
    },
    advertencias: adv,
  };
}

// ───────────── Formato B: ahorros H.02 (4955) ─────────────
const RX_SIGNO = /^\s*(\d{2})\s+(\d{2})\s+\$\s*([\d,]+\.\d{2})\s*([+-])\s+(\d{3,8})\s+(.*?)\s+(\S+)\s*$/;
const RX_SIGNO_INICIO = /^\s*\d{2}\s+\d{2}\s+\$\s*[\d,]+\.\d{2}/;
const RX_RUIDO_SIGNO = /^(Fecha\s+Valor|CUENTA DE|\d{4}\s\d{4}\s\d{4}|Banco Davivienda|H\.\d+|Este producto|Recuerde|Cualquier|\(\+57|Correo|www\.|Saldo|M.s\s+Cr|Menos\s+D|Nuevo)/i;

/** ¿Hay filas "DD MM  $ valor+|-  Doc ..."? (formato H.02) */
export function esFormatoAhorrosSigno(texto: string): boolean {
  return texto.split(/\r?\n|\f/).some((l) => RX_SIGNO.test(l));
}

function parseAhorrosSigno(texto: string): { extracto: ExtractoNormalizado; advertencias: string[] } {
  const adv: string[] = [];
  const lineas = texto.replace(/\r/g, "").replace(/\f/g, "\n").split("\n");

  const cuenta = (texto.match(/\b(\d{4}\s\d{4}\s\d{4})\b/) ?? [])[1] ?? "";
  const cliente = (texto.match(/Apreciado Cliente\s+([^\n]+)/i) ?? [])[1]?.trim() ?? "";
  const per = texto.match(/INFORME DEL MES:\s*([A-Za-z]+)\s*\/\s*(\d{4})/i);
  if (!per) throw new Error("No se encontró 'INFORME DEL MES: MES /AÑO'.");
  const mesIdx = MESES.indexOf(per[1].toUpperCase());
  if (mesIdx < 0) throw new Error(`Mes no reconocido: ${per[1]}`);
  const anio = Number(per[2]);

  const req = (re: RegExp, nombre: string) => {
    const m = texto.match(re);
    if (!m) throw new Error(`No se encontró ${nombre} en el resumen.`);
    return montoUS(m[1]);
  };
  const opt = (re: RegExp) => { const m = texto.match(re); return m ? montoUS(m[1]) : null; };
  const saldoAnterior = req(/Saldo Anterior\s+(\$?\s*[\d,]+\.\d{2})/i, "Saldo Anterior");
  const saldoActual = req(/Nuevo Saldo\s+(\$?\s*[\d,]+\.\d{2})/i, "Nuevo Saldo");
  const totalCre = opt(/M.s\s+Cr.ditos\s+(\$?\s*[\d,]+\.\d{2})/i);
  const totalDeb = opt(/Menos\s+D.bitos\s+(\$?\s*[\d,]+\.\d{2})/i);

  const movimientos: Movimiento[] = [];
  let ultimo: Movimiento | null = null;
  let sumDeb = 0, sumCre = 0, intereses = 0, blancos = 0;

  for (const l of lineas) {
    if (!l.trim()) { blancos++; continue; }
    if (blancos >= 4) ultimo = null; // fin de hoja: lo que sigue es pie legal
    blancos = 0;
    const m = RX_SIGNO.exec(l);
    if (m) {
      const v = montoUS(m[3]);
      const entra = m[4] === "+";
      if (entra) sumCre += v; else sumDeb += v;
      ultimo = {
        id: `ext-${movimientos.length + 1}`,
        fecha: `${anio}-${m[2]}-${m[1]}`,
        descripcion: m[6].replace(/\s+/g, " ").trim(),
        detalle: `Doc ${m[5]} · Of. ${m[7]}`,
        valor: round2(entra ? v : -v), // + entra al banco, − sale del banco
        matched: false,
        origen: "extracto",
      };
      movimientos.push(ultimo);
      continue;
    }
    if (RX_SIGNO_INICIO.test(l)) { adv.push(`Línea con fecha NO interpretada: ${l.trim()}`); ultimo = null; continue; }
    const c = l.trim();
    const sangria = l.length - l.trimStart().length;
    if (ultimo && sangria >= 30 && !RX_RUIDO_SIGNO.test(c)) ultimo.descripcion = `${ultimo.descripcion} ${c}`.replace(/\s+/g, " ");
  }
  if(!movimientos.length) validarMesSinActividad(texto,lineas,saldoAnterior,saldoActual,totalCre,totalDeb)

  for (const mv of movimientos) if (mv.valor > 0 && /intereses|rendimiento/i.test(mv.descripcion)) intereses += mv.valor;

  sumDeb = round2(sumDeb); sumCre = round2(sumCre);
  if (totalDeb !== null && sumDeb !== totalDeb) adv.push(`Débitos leídos ${sumDeb} ≠ Menos Débitos del extracto ${totalDeb}`);
  if (totalCre !== null && sumCre !== totalCre) adv.push(`Créditos leídos ${sumCre} ≠ Más Créditos del extracto ${totalCre}`);
  if (round2(saldoAnterior + sumCre - sumDeb) !== saldoActual) adv.push("Saldo anterior + créditos − débitos ≠ Nuevo saldo");

  return {
    extracto: {
      banco: "Davivienda", cliente, cuenta,
      periodo: `${anio}-${String(mesIdx + 1).padStart(2, "0")}`,
      saldoAnterior, saldoActual, intereses: round2(intereses), movimientos,
    },
    advertencias: adv,
  };
}

/** Lee el TXT del banco: UTF-8 si es válido; si no, ISO-8859-1 (el banco suele entregarlo así). */
export async function leerTxtLatin1(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder("iso-8859-1").decode(buf);
  }
}

/** Punto de entrada que usa PaginaCuenta.tsx. Lanza error (se muestra en pantalla) si algo no cuadra. */
export function parseExtractoDavivienda(texto: string): ExtractoNormalizado {
  let r;
  if (esFormatoAhorrosSigno(texto)) r = parseAhorrosSigno(texto);        // B) H.02 (4955)
  else if (esFormatoAhorros(texto)) r = parseAhorros(texto);             // A) DAMAS (0435)
  else throw new Error("Formato de extracto Davivienda no reconocido (se esperaba 'INFORME DEL MES' y 'Saldo Anterior').");
  if (r.advertencias.length > 0) throw new Error("El extracto no cuadra: " + r.advertencias.join(" | "));
  return r.extracto;
}
