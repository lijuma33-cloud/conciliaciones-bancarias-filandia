import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../firebase/AuthContext";
import { cuentasVisiblesPara, historicoDeCuenta, obtenerUltimaConciliacion } from "../firebase/datos";
import type { Cuenta, EstadoConciliacion } from "../types/domain";

/** Primer mes que se controla. Meses anteriores NO se muestran (solo afecta al 2026; 2027+ ve todos los meses). */
const MES_INICIO_CONTROL = "2026-08";

type Celda = "VERIFICADA" | "POR_VERIFICAR" | "DIFERENCIAS" | "SIN_CONCILIAR" | "NO_APLICA" | "FUTURO";
interface Reg { estado?: EstadoConciliacion; verificado?: boolean }

const ESTILO: Record<Celda, { bg: string; color: string; s: string; t: string }> = {
  VERIFICADA:    { bg: "#e6f4ea", color: "#1e7e34", s: "✓", t: "Conciliada y verificada" },
  POR_VERIFICAR: { bg: "#fff3cd", color: "#8a6d00", s: "⏳", t: "Conciliada — falta verificar" },
  DIFERENCIAS:   { bg: "#f1f1f1", color: "#777",    s: "≠", t: "Con diferencias (no verificable)" },
  SIN_CONCILIAR: { bg: "#f1f1f1", color: "#999",    s: "✕", t: "Sin conciliar" },
  NO_APLICA:     { bg: "transparent", color: "#bbb", s: "–", t: "No aplica" },
  FUTURO:        { bg: "transparent", color: "#ccc", s: "·", t: "Mes aún no vencido" },
};

const MESES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

function mesActual(): string {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
}

export function PaginaVerificaciones() {
  const { perfil } = useAuth();
  const hoy = mesActual();
  const anioActual = Number(hoy.slice(0, 4));
  const anios = Array.from({ length: Math.max(1, anioActual - 2026 + 2) }, (_, i) => 2026 + i);

  const [cuentas, setCuentas] = useState<Cuenta[]>([]);
  const [datos, setDatos] = useState<Record<string, Record<string, Reg>>>({});
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [anio, setAnio] = useState(Math.min(Math.max(anioActual, 2026), anios[anios.length - 1]));
  const [banco, setBanco] = useState("");
  const [texto, setTexto] = useState("");
  const [soloPendientes, setSoloPendientes] = useState(true);

  useEffect(() => {
    if (!perfil) return;
    let activo = true;
    (async () => {
      try {
        const cs = await cuentasVisiblesPara(perfil);
        const mapa: Record<string, Record<string, Reg>> = {};
        await Promise.all(
          cs.map(async (c) => {
            const hist = (await historicoDeCuenta(c.id)) as { periodo: string; estado?: EstadoConciliacion }[];
            const porPeriodo: Record<string, Reg> = {};
            await Promise.all(
              hist
                .filter((h) => h.periodo >= MES_INICIO_CONTROL)
                .map(async (h) => {
                  const reg: Reg = { estado: h.estado };
                  // Solo las CONCILIADA pueden verificarse: se lee la última versión (fuente real del flag).
                  if (h.estado === "CONCILIADA") {
                    const v = await obtenerUltimaConciliacion(c.id, h.periodo);
                    reg.verificado = !!v?.verificado;
                  }
                  porPeriodo[h.periodo] = reg;
                })
            );
            mapa[c.id] = porPeriodo;
          })
        );
        if (activo) { setCuentas(cs); setDatos(mapa); }
      } catch (e) {
        if (activo) setError(e instanceof Error ? e.message : "No fue posible cargar el informe.");
      } finally {
        if (activo) setCargando(false);
      }
    })();
    return () => { activo = false; };
  }, [perfil]);

  const periodos = useMemo(
    () => MESES.map((_, i) => `${anio}-${String(i + 1).padStart(2, "0")}`).filter((p) => p >= MES_INICIO_CONTROL),
    [anio]
  );

  function celda(c: Cuenta, p: string): Celda {
    if (c.periodoInicio && p < c.periodoInicio) return "NO_APLICA";
    if (p >= hoy) return "FUTURO"; // se concilia mes vencido
    const r = datos[c.id]?.[p];
    if (!r) return "SIN_CONCILIAR";
    if (r.estado === "CONCILIADA") return r.verificado ? "VERIFICADA" : "POR_VERIFICAR";
    return "DIFERENCIAS";
  }

  const filas = useMemo(() => {
    const t = texto.trim().toLowerCase();
    return cuentas
      .filter((c) => (!banco || c.banco === banco) && (!t || c.enlace.toLowerCase().includes(t) || (c.numeroCuenta ?? "").includes(t)))
      .sort((a, b) => a.item - b.item)
      .map((c) => {
        const celdas = periodos.map((p) => celda(c, p));
        return { c, celdas, porVerificar: celdas.filter((x) => x === "POR_VERIFICAR").length };
      })
      .filter((f) => !soloPendientes || f.porVerificar > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuentas, datos, periodos, banco, texto, soloPendientes]);

  const totalPorMes = periodos.map((_, i) => filas.filter((f) => f.celdas[i] === "POR_VERIFICAR").length);
  const totalGeneral = totalPorMes.reduce((a, b) => a + b, 0);

  if (cargando) return <p className="cargando">Cargando informe…</p>;
  if (error) return <p className="error">{error}</p>;

  return (
    <div className="dashboard">
      <style>{`@media print { .barra-superior, .no-imprimir, .migas { display: none !important; } }`}</style>

      <div className="dashboard-panel-cabecera">
        <div>
          <h2>Control de verificación — {anio}</h2>
          <p className="ayuda">
            Cuentas con conciliación en estado CONCILIADA pendientes de verificar.
            {anio === 2026 && ` Desde ${MES_INICIO_CONTROL}.`} Solo meses vencidos.
          </p>
        </div>
        <strong className="dashboard-badge-rojo">{totalGeneral} por verificar</strong>
      </div>

      <div className="no-imprimir" style={{ display: "flex", gap: ".75rem", flexWrap: "wrap", margin: ".75rem 0" }}>
        <label>Año <select value={anio} onChange={(e) => setAnio(Number(e.target.value))}>{anios.map((a) => <option key={a} value={a}>{a}</option>)}</select></label>
        <label>Banco <select value={banco} onChange={(e) => setBanco(e.target.value)}><option value="">Todos</option><option>Agrario</option><option>Davivienda</option><option>Bancolombia</option></select></label>
        <input type="text" placeholder="Buscar cuenta…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        <label><input type="checkbox" checked={soloPendientes} onChange={(e) => setSoloPendientes(e.target.checked)} /> Solo cuentas con pendientes</label>
        <button className="boton-primario" onClick={() => window.print()}>Imprimir</button>
      </div>

      <div style={{ overflowX: "auto" }}>
        <table className="tabla-cuentas">
          <thead>
            <tr>
              <th>Banco</th><th>Cuenta</th>
              {periodos.map((p) => <th key={p} style={{ textAlign: "center" }}>{MESES[Number(p.slice(5)) - 1]}</th>)}
              <th style={{ textAlign: "center" }}>Por verificar</th>
            </tr>
          </thead>
          <tbody>
            {filas.map(({ c, celdas, porVerificar }) => (
              <tr key={c.id}>
                <td>{c.banco}</td>
                <td><Link to={`/cuentas/${c.id}`}><strong>{c.enlace}</strong></Link>{c.numeroCuenta && <small style={{ display: "block", color: "var(--gris-500)" }}>{c.numeroCuenta}</small>}</td>
                {celdas.map((x, i) => (
                  <td key={periodos[i]} title={ESTILO[x].t} style={{ textAlign: "center", background: ESTILO[x].bg, color: ESTILO[x].color, fontWeight: 600 }}>{ESTILO[x].s}</td>
                ))}
                <td style={{ textAlign: "center", fontWeight: 700 }}>{porVerificar}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}><strong>Total por verificar</strong></td>
              {totalPorMes.map((n, i) => <td key={periodos[i]} style={{ textAlign: "center", fontWeight: 700 }}>{n}</td>)}
              <td style={{ textAlign: "center", fontWeight: 700 }}>{totalGeneral}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      {filas.length === 0 && <p className="ayuda">No hay cuentas pendientes de verificar con los filtros actuales.</p>}

      <p className="ayuda" style={{ marginTop: ".75rem" }}>
        {(Object.keys(ESTILO) as Celda[]).map((k) => `${ESTILO[k].s} ${ESTILO[k].t}`).join("  ·  ")}
      </p>
    </div>
  );
}
