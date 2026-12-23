import { calcularTotales } from "../engine/totales";
// ══════════════════════════════════════════════════════════════════
// Genera el XLSX de evidencia con la MISMA estructura que el formato
// impreso RE-GF-07: membrete, tabla CONCEPTO/LIBROS/EXTRACTO por
// categoría de partida, sumas iguales, diferencia, firmas.
//
// Limitación real: la librería SheetJS (xlsx) en su versión gratuita
// no soporta negrita ni bordes al escribir — solo la versión de pago
// (Pro) los permite. El contenido y el orden de las filas son
// idénticos al formato impreso; el PDF (botón "Imprimir / evidencia")
// es el que sí reproduce la tipografía y los estilos exactos.
// ══════════════════════════════════════════════════════════════════
import * as XLSX from "xlsx";
import { ENTIDAD } from "../config/entidad";
import type { Cuenta, PartidaAnterior, ResultadoConciliacion } from "../types/domain";
import {detalleImpresion} from "./detalleImpresion"
import { type Firmante } from "../components/FormatoImpresion";
import { fmtCOP } from "./normalizacion";

const ETIQUETA_TIPO: Record<PartidaAnterior["tipo"], string> = {
  REND: "Rendimientos Financieros",
  CLNB: "Consignaciones en Libros y no Bancos",
  CBNL: "Consignaciones en Bancos y no Libros",
  PLNB: "Pagos en Libros y no Bancos",
  PBNL: "Pagos en Bancos y no Libros",
};
const ORDEN_TIPO: PartidaAnterior["tipo"][] = ["REND", "CLNB", "CBNL", "PLNB", "PBNL"];

export function exportarConciliacionXlsx(
  cuenta: Cuenta,
  resultado: ResultadoConciliacion,
  firmantes: Firmante[] = []
) {
  const porTipo = (tipo: PartidaAnterior["tipo"]) => resultado.partidasConciliatorias.filter((p) => p.tipo === tipo);
  const ajusteAprox = resultado.ajusteAproximacion?.valor ?? 0;
  const { totalTipo, sumasIgualesLibros, saldoPendiente } = calcularTotales(resultado);

  const filas: (string | number)[][] = [
    [ENTIDAD.encabezado1],
    [ENTIDAD.encabezado2 + " · " + ENTIDAD.encabezado3],
    [],
    [ENTIDAD.nombre],
    [`NIT. ${ENTIDAD.nit}`],
    ["CONCILIACIÓN BANCARIA"],
    [`Cuenta No. ${cuenta.numeroCuenta ?? "—"} · ${cuenta.enlace}`, "", `Período: ${resultado.periodo}`],
    resultado.verificado ? [`VERIFICADO por ${resultado.verificadoPor ?? ""} el ${resultado.verificadoEn ? new Date(resultado.verificadoEn).toLocaleDateString("es-CO") : ""}`] : [],
    [],
    ["CONCEPTO", "SALDO SEGÚN LIBROS", "SALDO SEGÚN EXTRACTO"],
    ["Saldo del período", fmtCOP(resultado.saldoLibro), fmtCOP(resultado.saldoExtracto)],
    ["PARTIDAS CONCILIATORIAS"],
  ];

  for (const tipo of ORDEN_TIPO) {
    filas.push([ETIQUETA_TIPO[tipo], fmtCOP(totalTipo(tipo)), "—"]);
    for (const p of porTipo(tipo)) {
      filas.push([detalleImpresion(p,resultado).linea, fmtCOP(p.valorAbsoluto), ""]);
    }
  }

  if (resultado.ajusteAproximacion) filas.push(["Ajuste por aproximación", fmtCOP(ajusteAprox), "—"]);
  filas.push(
    ["SUMAS IGUALES", fmtCOP(sumasIgualesLibros), fmtCOP(resultado.saldoExtracto)],
    ["DIFERENCIA (debe ser $ 0,00)", fmtCOP(saldoPendiente), fmtCOP(saldoPendiente)],
    [],
    []
  );

  if (firmantes.length > 0) {
    filas.push(firmantes.map((f) => f.nombre || "___________________"));
    filas.push(firmantes.map((f) => f.rol));
    filas.push([]);
  }

  filas.push(
    [`Filandia, Quindío · Sistema de Conciliación Bancaria · ${resultado.periodo}`],
    [],
    [`NIT ${ENTIDAD.nit}`, "", `Código: ${ENTIDAD.formatoCodigo}`],
    [`Dirección: ${ENTIDAD.direccion}`, "", `Versión: ${ENTIDAD.formatoVersion}`],
    [ENTIDAD.web, "", `Fecha: ${new Date().toLocaleDateString("es-CO")}`]
  );

  const ws = XLSX.utils.aoa_to_sheet(filas);
  ws["!cols"] = [45,20,20].map((min,i)=>({wch:Math.max(min,(firmantes[i]?.nombre.length??0)+3,(firmantes[i]?.rol.length??0)+3)}));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Conciliación");
  XLSX.writeFile(wb, `Conciliacion_${cuenta.id}_${resultado.periodo}_v${resultado.version}.xlsx`);
}

// ══════════════════════════════════════════════════════════════════
// Relación de partidas NO cruzadas (banco, libro y partidas anteriores)
// para facilitar el cruce manual en Excel. Valores NUMÉRICOS (se pueden
// filtrar, ordenar y sumar), con columna "Cruce #" para marcar a mano
// qué partidas van juntas.
// ══════════════════════════════════════════════════════════════════
export function exportarPartidasNoCruzadasXlsx(
  cuenta: Cuenta,
  resultado: ResultadoConciliacion,
  partidasAnteriores: PartidaAnterior[]
) {
  const FMT = "#,##0.00;[Red]-#,##0.00";
  const construirHoja = (encabezados: string[], filas: (string | number)[][]) => {
    const ws = XLSX.utils.aoa_to_sheet([encabezados, ...filas]);
    const n = filas.length;
    // Columna C = Valor: formato numérico + fila de total con SUM.
    for (let r = 2; r <= n + 1; r++) {
      const c = ws[`C${r}`];
      if (c) c.z = FMT;
    }
    const total = filas.reduce((s, f) => s + (typeof f[2] === "number" ? f[2] : 0), 0);
    ws[`A${n + 2}`] = { t: "s", v: "TOTAL" };
    ws[`C${n + 2}`] = { t: "n", v: total, f: n > 0 ? `SUM(C2:C${n + 1})` : undefined, z: FMT };
    ws["!ref"] = `A1:E${n + 2}`;
    ws["!cols"] = [{ wch: 14 }, { wch: 60 }, { wch: 18 }, { wch: 10 }, { wch: 30 }];
    if (n > 0) ws["!autofilter"] = { ref: `A1:E${n + 1}` };
    return ws;
  };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    construirHoja(
      ["Fecha", "Descripción (banco)", "Valor", "Cruce #", "Observación"],
      resultado.pendientesExtracto.map((m) => [m.fecha, m.descripcion, m.valor, "", ""])
    ),
    "Banco"
  );
  XLSX.utils.book_append_sheet(
    wb,
    construirHoja(
      ["Fecha", "Descripción (libro)", "Valor", "Cruce #", "Observación"],
      resultado.pendientesLibro.map((m) => [m.fecha, m.descripcion, m.valor, "", ""])
    ),
    "Libro"
  );
  XLSX.utils.book_append_sheet(
    wb,
    construirHoja(
      ["Tipo", "Descripción (partida anterior)", "Valor", "Cruce #", "Observación"],
      partidasAnteriores.map((p) => [p.tipo, p.descripcion, p.valorAbsoluto, "", ETIQUETA_TIPO[p.tipo]])
    ),
    "Partidas anteriores"
  );
  XLSX.writeFile(wb, `PartidasNoCruzadas_${cuenta.id}_${resultado.periodo}.xlsx`);
}
