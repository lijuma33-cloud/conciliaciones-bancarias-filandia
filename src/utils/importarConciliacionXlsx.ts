// ══════════════════════════════════════════════════════════════════
// Importa un Excel de conciliación YA HECHO (una sola hoja, con el
// formato del libro de Seguimiento: bloque anclado en la fila "Saldo
// del período", categorías de partidas con su detalle, SUMAS IGUALES y
// DIFERENCIA). También lee los .xlsx que exporta esta misma app.
//
// Puerto al navegador de la lógica ya validada en
// scripts/migrar-seguimiento.ts (mismo tratamiento del signo "−"
// Unicode, categorías tolerantes y cuadre total vs. detalle).
// NUNCA se confía en la fila DIFERENCIA del Excel: se devuelve para
// compararla, pero el saldo pendiente se recalcula con la fórmula real.
// ══════════════════════════════════════════════════════════════════
import * as XLSX from "xlsx";
import type { PartidaAnterior } from "../types/domain";

type Tipo = PartidaAnterior["tipo"];
const SIGNO_TIPO: Record<Tipo, number> = { REND: 1, CBNL: 1, PLNB: 1, CLNB: -1, PBNL: -1 };
const MESES_TXT = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const NOMBRES_MES = MESES_TXT.map((m) => m[0].toUpperCase() + m.slice(1));

export interface ConciliacionImportada {
  saldoLibro: number;
  saldoExtracto: number;
  partidas: PartidaAnterior[];
  /** Diferencia que certificaba el Excel (solo informativa; no se usa en el cálculo). */
  diferenciaOriginal: number | null;
  /** Mes (1-12) detectado dentro del Excel; null si no se pudo detectar. */
  mesDetectado: number | null;
  advertencias: string[];
}

function tipoDeCategoria(etiqueta: string): Tipo | null {
  const t = etiqueta.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  if (/^rendimientos?\s+financieros?$/.test(t)) return "REND";
  if (/^consignacion(es)?\s+en\s+libros?\s+y\s+no\s+bancos?$/.test(t)) return "CLNB";
  if (/^consignacion(es)?\s+en\s+bancos?\s+y\s+no\s+libros?$/.test(t)) return "CBNL";
  if (/^pagos?\s+en\s+libros?\s+y\s+no\s+bancos?$/.test(t)) return "PLNB";
  if (/^pagos?\s+en\s+bancos?\s+y\s+no\s+libros?$/.test(t)) return "PBNL";
  if (/^retenci[oó]n\s+en\s+la\s+fuente$/.test(t)) return "PBNL";
  return null;
}

function pareceCategoriaNoReconocida(etiqueta: string): boolean {
  return /consignacion|^pago|rendimiento|retenci/.test(etiqueta.toLowerCase());
}

function esSoloGuion(v: unknown): boolean {
  return typeof v === "string" && v.trim() !== "" && /^[\s\-\u2010-\u2015\u2212]+$/.test(v);
}

function comoMonto(v: unknown): number | null {
  if (typeof v === "number") return v;
  if (typeof v === "string" && /\d/.test(v)) {
    const normalizado = v.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/[$\s]/g, "");
    if (/^-?\d{1,3}(\.\d{3})+\.\d{1,2}$/.test(normalizado)) {
      const i = normalizado.lastIndexOf(".");
      const n = parseFloat(normalizado.slice(0, i).replace(/\./g, "") + "." + normalizado.slice(i + 1));
      return isNaN(n) ? null : n;
    }
    const n = parseFloat(normalizado.replace(/\./g, "").replace(",", "."));
    return isNaN(n) ? null : n;
  }
  return null;
}

function primerMontoDerecha(row: unknown[], col: number): number | null {
  for (let c = col + 1; c < row.length; c++) {
    const m = comoMonto(row[c]);
    if (m != null) return m;
  }
  return null;
}

function dosSaldosDerecha(row: unknown[], col: number): [number | null, number | null] {
  const vals: (number | null)[] = [];
  for (let c = col + 1; c < row.length && vals.length < 2; c++) {
    const v = row[c];
    if (v == null || (typeof v === "string" && v.trim() === "")) continue;
    if (esSoloGuion(v)) { vals.push(0); continue; }
    const m = comoMonto(v);
    if (m != null) vals.push(m);
  }
  return [vals[0] ?? null, vals[1] ?? null];
}

/** Mes (1-12) que nombra un texto ("Marzo 2026" o "2026-03"); null si no hay o si el año no es el esperado. */
function mesDeTexto(t: string, anio: number): number | null {
  const s = t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const num = s.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (num) return Number(num[1]) === anio ? Number(num[2]) : null;
  const m = s.match(/(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)/);
  if (!m) return null;
  const y = s.match(/\b(19|20)\d{2}\b/);
  if (y && Number(y[0]) !== anio) return null;
  return MESES_TXT.indexOf(m[1] === "setiembre" ? "septiembre" : m[1]) + 1;
}

function detectarMes(filas: unknown[][], idxAnchor: number, limite: number, anio: number): number | null {
  for (let i = idxAnchor - 1; i >= Math.max(0, idxAnchor - 10); i--) {
    const cel = filas[i].find((c) => typeof c === "string" && /per[ií]odo\s*:/i.test(c));
    if (typeof cel === "string") {
      const m = mesDeTexto(cel, anio);
      if (m != null) return m;
      break;
    }
  }
  for (let i = idxAnchor; i < Math.min(filas.length, limite, idxAnchor + 45); i++) {
    const cel = filas[i].find((c) => typeof c === "string" && /Conciliaci[oó]n Banca/i.test(c) && /(19|20)\d{2}/.test(c));
    if (typeof cel === "string") {
      const m = mesDeTexto(cel, anio);
      if (m != null) return m;
      break;
    }
  }
  return null;
}

interface Detalle { descripcion: string; tipo: Tipo; valorAbsoluto: number }
interface Categoria { nombre: string; tipo: Tipo; total: number; detalleSuma: number; detalle: Detalle[] }

/** Usa el detalle cuando suma lo mismo que el total; si el mes no cuadra, prueba alternar total/detalle por categoría. */
function armarPartidas(cats: Categoria[], sl: number, se: number, advertencias: string[]): Detalle[] {
  const TOL = 2;
  const desajustadas = cats.map((c, i) => (Math.abs(c.detalleSuma - c.total) > TOL ? i : -1)).filter((i) => i >= 0);
  const usarDetalle = cats.map((c) => Math.abs(c.detalleSuma - c.total) <= TOL);

  const construir = (uso: boolean[]): Detalle[] => {
    const out: Detalle[] = [];
    cats.forEach((c, i) => {
      if (uso[i]) out.push(...c.detalle);
      else if (Math.abs(c.total) > TOL) {
        out.push({ descripcion: `${c.nombre} (total de categoría, sin desglose confiable)`, tipo: c.tipo, valorAbsoluto: Math.abs(c.total) });
      }
    });
    return out;
  };
  const dif = (ps: Detalle[]) => sl + ps.reduce((a, p) => a + SIGNO_TIPO[p.tipo] * p.valorAbsoluto, 0) - se;

  let elegido = construir(usarDetalle);
  let usoFinal = usarDetalle;

  if (Math.abs(dif(elegido)) > 1 && desajustadas.length > 0 && desajustadas.length <= 10) {
    let mejor: { uso: boolean[]; ps: Detalle[]; cambios: number } | null = null;
    const n = desajustadas.length;
    for (let mask = 1; mask < 1 << n; mask++) {
      const uso = [...usarDetalle];
      let cambios = 0;
      for (let b = 0; b < n; b++) if (mask & (1 << b)) { uso[desajustadas[b]] = !uso[desajustadas[b]]; cambios++; }
      const ps = construir(uso);
      if (Math.abs(dif(ps)) <= 1 && (!mejor || cambios < mejor.cambios)) mejor = { uso, ps, cambios };
    }
    if (mejor) {
      const cambiadas = desajustadas
        .filter((i) => mejor!.uso[i] !== usarDetalle[i])
        .map((i) => `"${cats[i].nombre}" (total digitado ${cats[i].total}, detalle suma ${cats[i].detalleSuma})`);
      advertencias.push(`El total digitado no coincidía con el detalle en ${cambiadas.join("; ")}. Se usó la alternativa con la que el mes cuadra. Confirmar contra el Excel.`);
      elegido = mejor.ps;
      usoFinal = mejor.uso;
    }
  }
  cats.forEach((c, i) => {
    if (!usoFinal[i] && Math.abs(c.total) > TOL && Math.abs(c.detalleSuma - c.total) > TOL) {
      advertencias.push(`Categoría "${c.nombre}": total ${c.total} cargado sin desglose (el detalle listado suma ${c.detalleSuma}).`);
    }
  });
  return elegido;
}

interface Bloque {
  sl: number | null; se: number | null; cats: Categoria[]; dif: number | null;
  mes: number | null; advertencias: string[]; fila: number;
}

function leerBloque(filas: unknown[][], idx: number, col: number, limite: number, anio: number): Bloque {
  const [sl, se] = dosSaldosDerecha(filas[idx], col);
  const cats: Categoria[] = [];
  const advertencias: string[] = [];
  let actual: Categoria | null = null;
  let dif: number | null = null;

  for (let i = idx + 1; i < limite; i++) {
    const row = filas[i];
    const etiqueta = typeof row[col] === "string" ? (row[col] as string).trim() : "";
    if (!etiqueta) continue;
    if (/^diferencia/i.test(etiqueta)) { dif = primerMontoDerecha(row, col); break; }
    if (/^sumas iguales/i.test(etiqueta)) { actual = null; continue; }
    if (/^partidas conciliatorias$/i.test(etiqueta)) continue;

    const tipo = tipoDeCategoria(etiqueta);
    if (tipo) {
      actual = { nombre: etiqueta, tipo, total: primerMontoDerecha(row, col) ?? 0, detalleSuma: 0, detalle: [] };
      cats.push(actual);
      continue;
    }
    if (actual) {
      const valor = primerMontoDerecha(row, col);
      if (valor != null) {
        actual.detalleSuma += valor;
        actual.detalle.push({ descripcion: etiqueta, tipo: actual.tipo, valorAbsoluto: Math.abs(valor) });
      }
    } else if (pareceCategoriaNoReconocida(etiqueta)) {
      advertencias.push(`Fila ${i + 1} "${etiqueta}" parece una categoría de partida pero no calzó con ninguna reconocida; NO se cargó. Valor: ${primerMontoDerecha(row, col) ?? "no numérico"}.`);
    }
  }
  return { sl, se, cats, dif, mes: detectarMes(filas, idx, limite, anio), advertencias, fila: idx + 1 };
}

export function leerConciliacionXlsx(wb: XLSX.WorkBook, anio: number, mes: number): ConciliacionImportada {
  const advertencias: string[] = [];
  if (wb.SheetNames.length === 0) throw new Error("El archivo no tiene hojas.");
  if (wb.SheetNames.length > 1) advertencias.push(`El archivo tiene ${wb.SheetNames.length} hojas; se leyó solo la primera ("${wb.SheetNames[0]}").`);

  const ws = wb.Sheets[wb.SheetNames[0]];
  const filas = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null, raw: true }) as unknown[][];

  const anclas: { i: number; col: number }[] = [];
  for (let i = 0; i < filas.length; i++) {
    for (let c = 0; c < Math.min(4, filas[i].length); c++) {
      if (typeof filas[i][c] === "string" && /^saldo del per[ií]odo$/i.test((filas[i][c] as string).trim())) {
        anclas.push({ i, col: c });
        break;
      }
    }
  }
  if (anclas.length === 0) {
    throw new Error('No se encontró la fila "Saldo del período". El Excel debe tener el formato del Seguimiento (CONCEPTO / SALDO SEGÚN LIBROS / SALDO SEGÚN EXTRACTO).');
  }

  const bloques = anclas.map((a, k) => leerBloque(filas, a.i, a.col, k + 1 < anclas.length ? anclas[k + 1].i : filas.length, anio));

  let b = bloques.find((x) => x.mes === mes);
  if (!b) {
    if (bloques.length > 1) {
      const meses = bloques.map((x) => (x.mes ? NOMBRES_MES[x.mes - 1] : `fila ${x.fila} (mes no detectado)`)).join(", ");
      throw new Error(`El Excel tiene ${bloques.length} bloques (${meses}) y ninguno es ${NOMBRES_MES[mes - 1]}. Debe traer una sola conciliación.`);
    }
    b = bloques[0];
    if (b.mes != null && b.mes !== mes) {
      throw new Error(`El Excel corresponde a ${NOMBRES_MES[b.mes - 1]}, pero el período seleccionado es ${NOMBRES_MES[mes - 1]} ${anio}. Cambia el mes y vuelve a importar.`);
    }
  } else if (bloques.length > 1) {
    advertencias.push(`El archivo tiene ${bloques.length} bloques; se tomó el de ${NOMBRES_MES[mes - 1]}.`);
  }
  if (b.mes == null) advertencias.push(`No se pudo detectar el mes dentro del Excel; se cargó como ${NOMBRES_MES[mes - 1]} ${anio}. Verifica que sea el correcto.`);
  advertencias.push(...b.advertencias);

  if (b.sl == null || b.se == null) {
    throw new Error('No se pudieron leer los saldos de la fila "Saldo del período" (libros y extracto).');
  }

  const detalle = armarPartidas(b.cats, b.sl, b.se, advertencias);
  const partidas: PartidaAnterior[] = detalle.map((d, i) => ({
    id: `imp-${i}`,
    descripcion: d.descripcion,
    tipo: d.tipo,
    valorAbsoluto: d.valorAbsoluto,
    matched: true, // ya clasificadas (igual que "Clasificar como partida"): no se ofrecen para cruce manual
  }));

  return { saldoLibro: b.sl, saldoExtracto: b.se, partidas, diferenciaOriginal: b.dif, mesDetectado: b.mes, advertencias };
}
