import {obtenerUltimaConciliacion} from "../firebase/datos"
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { collection, getDocs } from "firebase/firestore";
import * as XLSX from "xlsx";
import { db } from "../firebase/config";
import type { Cuenta, ResultadoConciliacion } from "../types/domain";
import { RUBROS_CUENTAS } from "../data/rubros";

interface Fila {
  cuentaId: string;
  cuenta: string;
  banco: string;
  rubro: string;
  nombreRubro: string;
  corte: string; // "2026-07"
  valor: number;
  sinRubro: boolean;
}

const MESES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

function etiquetaPeriodo(p: string): string {
  const [a, m] = p.split("-");
  const i = Number(m) - 1;
  return i >= 0 && i < 12 ? `${MESES[i]} ${a}` : p;
}

const soloDigitos = (s: string) => s.replace(/\D/g, "");

/** Número de cuenta = dígitos al inicio del id ("0021-5-salud-publica-ah" → "00215"). */
function claveInicial(texto: string): string {
  const m = texto.trim().match(/^[\d\s-]+/);
  return m ? soloDigitos(m[0]) : "";
}

const fmt = (n: number) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 2 }).format(n);

async function cargar(): Promise<{ filas: Fila[]; sinConciliacion: string[] }> {
  const snap = await getDocs(collection(db, "cuentas"));
  const cuentas = snap.docs.filter(d=>!d.data().archivada).map((d) => ({ ...(d.data() as Omit<Cuenta, "id">), id: d.id }) as Cuenta);
  const rubros = new Map(RUBROS_CUENTAS.map((r) => [r.clave, r]));

  const resultados = await Promise.all(
    cuentas.map(async (c) => {
      const conc = await getDocs(collection(db, "cuentas", c.id, "conciliaciones"));
      const periodos = conc.docs.filter(d=>!d.data().archivada).map((d) => d.id).sort();
      if (periodos.length === 0) return { c, r: null as ResultadoConciliacion | null, periodo: "" };
      const periodo = periodos[periodos.length - 1];
      return { c, r: await obtenerUltimaConciliacion(c.id,periodo), periodo };
    })
  );

  const filas: Fila[] = [];
  const sinConciliacion: string[] = [];
  for (const { c, r, periodo } of resultados) {
    if (!r) {
      sinConciliacion.push(c.enlace);
      continue;
    }
    // Partidas conciliatorias vigentes al cierre = las que siguen pendientes (las cruzadas ya salieron de esta lista).
    const rend = (r.partidasConciliatorias ?? []).filter((p) => p.tipo === "REND");
    let valor = rend.reduce((s, p) => s + p.valorAbsoluto, 0);
    // Mes migrado sin detalle propio: se usa lo que trajo el Seguimiento.
    if (rend.length === 0 && r.migrada && c.historicoMigrado?.periodoCierre === periodo) {
      valor = c.historicoMigrado.partidas.filter((p) => p.tipo === "REND").reduce((s, p) => s + p.valorAbsoluto, 0);
    }
    valor = Math.round(valor * 100) / 100;
    if (valor <= 0) continue;

    const rub = rubros.get(claveInicial(c.id)) ?? rubros.get(claveInicial(c.enlace));
    filas.push({
      cuentaId: c.id,
      cuenta: rub?.enlace ?? c.enlace,
      banco: rub?.banco ?? c.banco,
      rubro: rub?.rubro ?? "SIN RUBRO",
      nombreRubro: rub?.nombreRubro ?? "Cuenta sin rubro en la pestaña Rendimientos financieros",
      corte: periodo,
      valor,
      sinRubro: !rub,
    });
  }
  filas.sort((a, b) => a.banco.localeCompare(b.banco) || a.cuenta.localeCompare(b.cuenta));
  return { filas, sinConciliacion };
}

export function PaginaRendimientos() {
  const [filas, setFilas] = useState<Fila[]>([]);
  const [sinConc, setSinConc] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [banco, setBanco] = useState("");

  useEffect(() => {
    cargar()
      .then((r) => {
        setFilas(r.filas);
        setSinConc(r.sinConciliacion);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setCargando(false));
  }, []);

  const bancos = useMemo(() => Array.from(new Set(filas.map((f) => f.banco))).sort(), [filas]);
  const visibles = useMemo(() => (banco ? filas.filter((f) => f.banco === banco) : filas), [filas, banco]);
  const total = visibles.reduce((s, f) => s + f.valor, 0);
  const porBanco = useMemo(() => {
    const m = new Map<string, number>();
    for (const f of visibles) m.set(f.banco, (m.get(f.banco) ?? 0) + f.valor);
    return Array.from(m.entries());
  }, [visibles]);
  const hoy = new Date().toLocaleDateString("es-CO", { day: "2-digit", month: "long", year: "numeric" });

  function exportarXlsx() {
    const aoa: (string | number)[][] = [
      ["Cuenta bancaria", "Banco", "Rubro presupuestal", "Nombre del rubro", "Corte", "Valor"],
      ...visibles.map((f) => [f.cuenta, f.banco, f.rubro, f.nombreRubro, etiquetaPeriodo(f.corte), f.valor]),
      ["", "", "", "TOTAL", "", total],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = [{ wch: 34 }, { wch: 13 }, { wch: 16 }, { wch: 52 }, { wch: 16 }, { wch: 16 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Rendimientos pendientes");
    XLSX.writeFile(wb, "Rendimientos_pendientes.xlsx");
  }

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: 16 }}>
      <style>{`
        @page { size: landscape; margin: 12mm; }
        @media print {
          body * { visibility: hidden; }
          #informe-rend, #informe-rend * { visibility: visible; }
          #informe-rend { position: absolute; left: 0; top: 0; width: 100%; }
          .no-print { display: none !important; }
        }
        #informe-rend table { width: 100%; border-collapse: collapse; font-size: 13px; }
        #informe-rend th, #informe-rend td { border: 1px solid #444; padding: 4px 6px; }
        #informe-rend th { background: #e8e8e8; text-align: left; }
        #informe-rend td.num, #informe-rend th.num { text-align: right; white-space: nowrap; }
      `}</style>

      <div className="no-print" style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginBottom: 12 }}>
        <Link to="/">← Volver al Dashboard</Link>
        <select value={banco} onChange={(e) => setBanco(e.target.value)}>
          <option value="">Todos los bancos</option>
          {bancos.map((b) => (
            <option key={b} value={b}>{b}</option>
          ))}
        </select>
        <button onClick={() => window.print()} disabled={cargando || visibles.length === 0}>Imprimir</button>
        <button onClick={exportarXlsx} disabled={cargando || visibles.length === 0}>Exportar XLSX</button>
      </div>

      {cargando && <p>Calculando rendimientos pendientes…</p>}
      {error && <p style={{ color: "#b00020" }}>Error: {error}</p>}

      {!cargando && !error && (
        <div id="informe-rend">
          <div style={{ textAlign: "center", marginBottom: 10 }}>
            <strong>MUNICIPIO DE FILANDIA — SECRETARÍA DE HACIENDA</strong>
            <br />
            <strong>RENDIMIENTOS FINANCIEROS PENDIENTES DE REGISTRO EN LIBROS</strong>
            <br />
            <span style={{ fontSize: 12 }}>Según la última conciliación guardada de cada cuenta · Generado el {hoy}</span>
          </div>

          <table>
            <thead>
              <tr>
                <th>Cuenta bancaria</th>
                <th>Banco</th>
                <th>Rubro presupuestal</th>
                <th>Nombre del rubro</th>
                <th>Corte</th>
                <th className="num">Valor</th>
              </tr>
            </thead>
            <tbody>
              {visibles.map((f) => (
                <tr key={f.cuentaId} style={f.sinRubro ? { color: "#b00020" } : undefined}>
                  <td>{f.cuenta}</td>
                  <td>{f.banco}</td>
                  <td>{f.rubro}</td>
                  <td>{f.nombreRubro}</td>
                  <td>{etiquetaPeriodo(f.corte)}</td>
                  <td className="num">{fmt(f.valor)}</td>
                </tr>
              ))}
              {visibles.length === 0 && (
                <tr><td colSpan={6}>No hay rendimientos pendientes en las conciliaciones guardadas.</td></tr>
              )}
            </tbody>
            <tfoot>
              {porBanco.length > 1 &&
                porBanco.map(([b, v]) => (
                  <tr key={b}>
                    <td colSpan={5} style={{ textAlign: "right" }}>Subtotal {b}</td>
                    <td className="num">{fmt(v)}</td>
                  </tr>
                ))}
              <tr>
                <th colSpan={5} style={{ textAlign: "right" }}>TOTAL</th>
                <th className="num">{fmt(total)}</th>
              </tr>
            </tfoot>
          </table>

          <div style={{ display: "flex", justifyContent: "space-around", marginTop: 60, fontSize: 13 }}>
            <div style={{ borderTop: "1px solid #000", width: 260, textAlign: "center", paddingTop: 4 }}>Elaboró</div>
            <div style={{ borderTop: "1px solid #000", width: 260, textAlign: "center", paddingTop: 4 }}>Revisó</div>
          </div>
        </div>
      )}

      {!cargando && sinConc.length > 0 && (
        <p className="no-print" style={{ marginTop: 16, fontSize: 13 }}>
          {sinConc.length} cuenta(s) sin ninguna conciliación guardada (no aparecen en el informe): {sinConc.join(", ")}.
        </p>
      )}
    </div>
  );
}
