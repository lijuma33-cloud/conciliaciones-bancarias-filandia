import type { PartidaAnterior, ResultadoConciliacion } from "../types/domain";

const signo = { REND: 1, CBNL: 1, PLNB: 1, CLNB: -1, PBNL: -1 };
export const centavos = (valor: number) => Math.round(valor * 100);

type Datos = Pick<ResultadoConciliacion, "saldoLibro" | "saldoExtracto" | "partidasConciliatorias" | "ajusteAproximacion">;

export function calcularTotales(r: Datos) {
  const subtotales = { REND: 0, CBNL: 0, PLNB: 0, CLNB: 0, PBNL: 0 };
  let libros = centavos(r.saldoLibro) + centavos(r.ajusteAproximacion?.valor ?? 0);
  for (const p of r.partidasConciliatorias) {
    const importe = centavos(p.valorAbsoluto);
    subtotales[p.tipo] += importe;
    libros += signo[p.tipo] * importe;
  }
  return {
    totalTipo: (tipo: PartidaAnterior["tipo"]) => subtotales[tipo] / 100,
    intereses: subtotales.REND / 100,
    sumasIgualesLibros: libros / 100,
    saldoPendiente: (libros - centavos(r.saldoExtracto)) / 100,
  };
}

// Versiones antiguas sumaban hasta 50 centavos sin incluirlos en el detalle.
// Solo reconstruir en memoria si ambos totales guardados confirman la omisión.
export function completarRendimiento(r: ResultadoConciliacion): ResultadoConciliacion {
  const id = `rend-actual-${r.periodo}`;
  const t = calcularTotales(r);
  const faltante = centavos(r.intereses) - centavos(t.intereses);
  if (!(faltante > 0 && faltante <= 50) ||
      centavos(t.saldoPendiente) + faltante !== centavos(r.saldoPendiente) ||
      r.partidasConciliatorias.some(p => p.id === id)) return r;
  return {
    ...r,
    partidasConciliatorias: [...r.partidasConciliatorias, {
      id, tipo: "REND", valorAbsoluto: faltante / 100, matched: false,
      descripcion: "Rendimiento del período reconstruido a partir de los intereses guardados",
    }],
  };
}
