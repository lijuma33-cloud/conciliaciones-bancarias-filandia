import {requiereCarga,ultimoMesVencido} from "../engine/inicio"
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../firebase/AuthContext";
import { cuentasVisiblesPara, historicoDeCuenta, guardarCuenta, actualizarPeriodoInicio, listarCuentas, borrarCuenta, registrarTrazabilidad, periodoAnterior } from "../firebase/datos";
import { fmtCOP } from "../utils/normalizacion";
import type { Banco, Cuenta, FormatoExtracto, EstadoConciliacion } from "../types/domain";

interface RegistroHistorico {
  periodo: string;
  estado?: EstadoConciliacion;
  saldoPendiente?: number;
  saldoLibro?: number;
  saldoExtracto?: number;
  actualizadoEn?: unknown;
  verificado?: boolean;
}

interface FilaCuenta extends Cuenta {
  estadoUltimoPeriodo?: EstadoConciliacion;
  ultimoPeriodo?: string;
  saldoActual?: number;
  saldoPendienteActual?: number;
  verificada?: boolean;
  historico: RegistroHistorico[];
}

function slug(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function nombreMes(periodo: string): string {
  const [a, m] = periodo.split("-");
  const fecha = new Date(Number(a), Number(m) - 1, 1);
  return fecha.toLocaleDateString("es-CO", { month: "short", year: "numeric" }).replace(".", "");
}

function periodoOrdenado(a: string, b: string): number {
  return a < b ? 1 : a > b ? -1 : 0;
}

function nombreMesLargo(periodo: string): string {
  const [a, m] = periodo.split("-");
  return new Date(Number(a), Number(m) - 1, 1).toLocaleDateString("es-CO", { month: "long", year: "numeric" });
}

function mesCorto(periodo: string): string {
  const [a, m] = periodo.split("-");
  return new Date(Number(a), Number(m) - 1, 1).toLocaleDateString("es-CO", { month: "short" }).replace(".", "");
}

/** Lista de períodos "yyyy-mm" desde `desde` hasta `hasta`, ambos inclusive. */
function listarPeriodos(desde: string, hasta: string): string[] {
  const res: string[] = [];
  let [a, m] = desde.split("-").map(Number);
  const [ah, mh] = hasta.split("-").map(Number);
  while (a < ah || (a === ah && m <= mh)) {
    res.push(`${a}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; a += 1; }
  }
  return res;
}

const ESTILO_CELDA: Record<string, { bg: string; color: string; simbolo: string; titulo: string }> = {
  CONCILIADA: { bg: "#e6f4ea", color: "#1e7e34", simbolo: "✓", titulo: "Conciliada" },
  DIFERENCIAS: { bg: "#fff3e0", color: "#b26a00", simbolo: "≠", titulo: "Con diferencias / en revisión" },
  FALTA: { bg: "#fdecea", color: "#c62828", simbolo: "✕", titulo: "Sin conciliar" },
};

function porcentaje(parte: number, total: number): string {
  if (!total) return "0%";
  return `${((parte / total) * 100).toFixed(1)}%`;
}

export function PaginaDashboard() {
  const navigate = useNavigate();
  const { perfil } = useAuth();
  const [filas, setFilas] = useState<FilaCuenta[]>([]);
  const [cargando, setCargando] = useState(true);
  const [errorCarga, setErrorCarga] = useState<string | null>(null);
  const [filtroTexto, setFiltroTexto] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<string | null>(null);
  const [filtroBanco, setFiltroBanco] = useState<string>("");
  const [mostrarFiltros, setMostrarFiltros] = useState(false);
  const [soloConPendientes, setSoloConPendientes] = useState(false);
  const [mostrarNuevaCuenta, setMostrarNuevaCuenta] = useState(false);
  const [creandoCuenta, setCreandoCuenta] = useState(false);
  const [errorCuenta, setErrorCuenta] = useState<string | null>(null);
  const [nuevaBanco, setNuevaBanco] = useState<Banco>("Agrario");
  const [nuevaEnlace, setNuevaEnlace] = useState("");
  const [nuevaTipoRecurso, setNuevaTipoRecurso] = useState("");
  const [nuevaNumeroCuenta, setNuevaNumeroCuenta] = useState("");
  const [nuevaFormato, setNuevaFormato] = useState<FormatoExtracto>("xlsx");
  const [nuevaPeriodoInicio, setNuevaPeriodoInicio] = useState(() => {
    const h = new Date();
    return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}`;
  });

  useEffect(() => {
    if (!perfil) return;
    let activo = true;
    setCargando(true);
    setErrorCarga(null);
    (async () => {
      try {
        const cuentas = await cuentasVisiblesPara(perfil);
        const conEstado = await Promise.all(
          cuentas.map(async (c) => {
            const hist = (await historicoDeCuenta(c.id)) as RegistroHistorico[];
            const ordenado = [...hist].sort((a, b) => periodoOrdenado(a.periodo, b.periodo));
            const ultimo = ordenado[0];
            return {
              ...c,
              estadoUltimoPeriodo: ultimo?.estado,
              ultimoPeriodo: ultimo?.periodo,
              saldoActual: ultimo?.saldoExtracto,
              saldoPendienteActual: ultimo?.saldoPendiente,
              verificada: ultimo?.verificado,
              historico: ordenado,
            };
          })
        );
        if (activo) setFilas(conEstado);
      } catch (e) {
        if (activo) setErrorCarga(e instanceof Error ? e.message : "No fue posible cargar el resumen.");
      } finally {
        if (activo) setCargando(false);
      }
    })();
    return () => { activo = false; };
  }, [perfil]);

  async function crearCuenta() {
    setErrorCuenta(null);
    if (!nuevaEnlace.trim()) { setErrorCuenta("El nombre de la cuenta es obligatorio."); return; }
    const id = slug(nuevaEnlace);
    const existentes = await listarCuentas();
    if (existentes.some((c) => c.id === id)) { setErrorCuenta("Ya existe una cuenta con un nombre muy similar — revisa el listado."); return; }
    setCreandoCuenta(true);
    try {
      const nueva: Cuenta = {
        id,
        item: existentes.length + 1,
        banco: nuevaBanco,
        enlace: nuevaEnlace.trim(),
        tipoRecurso: nuevaTipoRecurso.trim(),
        numeroCuenta: nuevaNumeroCuenta.trim() || undefined,
        formatoExtracto: nuevaFormato,
        periodoInicio: nuevaPeriodoInicio || undefined,
        reglasMatching: { toleranciaPesos: 1, permitirAgrupacion1aN: true, normalizarDescripcion: false },
        saldoInicialPendiente: false,
      };
      await guardarCuenta(nueva);
      setFilas((prev) => [...prev, { ...nueva, historico: [] }]);
      setMostrarNuevaCuenta(false);
      setNuevaEnlace(""); setNuevaTipoRecurso(""); setNuevaNumeroCuenta("");
    } catch(e){setErrorCuenta(String(e))} finally {
      setCreandoCuenta(false);
    }
  }

  async function cambiarInicio(f: Cuenta, valor: string) {
    if (!perfil || perfil.rol !== "administrador") return;
    await actualizarPeriodoInicio(f.id, valor || null);
    await registrarTrazabilidad({ uid: perfil.uid, accion: "periodo_inicio", cuentaId: f.id, detalle: valor || "todos los meses" });
    setFilas((prev) => prev.map((x) => (x.id === f.id ? { ...x, periodoInicio: valor || undefined } : x)));
  }

  async function eliminarCuenta(f: Cuenta) {
    if (!perfil || perfil.rol !== "administrador") return;
    const confirmado = window.confirm(
      `¿Seguro que quieres archivar la cuenta "${f.banco} — ${f.enlace}"? ` +
      `Podrás recuperarla desde la papelera.`
    );
    if (!confirmado) return;
    await borrarCuenta(f.id);
    await registrarTrazabilidad({ uid: perfil.uid, accion: "archivar_cuenta", cuentaId: f.id, detalle: `${f.banco} — ${f.enlace}` });
    setFilas((prev) => prev.filter((x) => x.id !== f.id));
  }

  const corte=ultimoMesVencido()
  const pendiente=(f:FilaCuenta)=>requiereCarga(f,f.historico.length>0,corte)
  const programada=(f:FilaCuenta)=>!!f.periodoInicio&&f.periodoInicio>corte&&!f.historico.length
  const exigibles=filas.filter(f=>!programada(f)).length
  const pendientesCarga = filas.filter(pendiente);
  const cuentasConPeriodo = filas.filter((f) => f.historico.length > 0);
  const conciliadas = filas.filter((f) => f.estadoUltimoPeriodo === "CONCILIADA").length;
  const conDiferencias = filas.filter((f) => f.estadoUltimoPeriodo === "CON_DIFERENCIAS").length;
  const pendientesRevision = filas.filter((f) => f.estadoUltimoPeriodo === "PENDIENTE_REVISION").length;
  const sinConciliar = filas.filter((f) => !programada(f) && !f.estadoUltimoPeriodo && !pendiente(f)).length;

  const periodos = useMemo(() => {
    const mapa = new Map<string, { periodo: string; conciliadas: number; diferencias: number; revision: number; cuentas: number; pendiente: number }>();
    filas.forEach((f) => f.historico.forEach((h) => {
      const actual = mapa.get(h.periodo) ?? { periodo: h.periodo, conciliadas: 0, diferencias: 0, revision: 0, cuentas: 0, pendiente: 0 };
      actual.cuentas += 1;
      if (h.estado === "CONCILIADA") actual.conciliadas += 1;
      if (h.estado === "CON_DIFERENCIAS") actual.diferencias += 1;
      if (h.estado === "PENDIENTE_REVISION") actual.revision += 1;
      actual.pendiente += h.saldoPendiente ?? 0;
      mapa.set(h.periodo, actual);
    }));
    return [...mapa.values()].sort((a, b) => a.periodo.localeCompare(b.periodo));
  }, [filas]);

  const ultimoPeriodoGlobal = periodos[periodos.length - 1]?.periodo;
  const periodoActual = ultimoPeriodoGlobal ? periodos.find((p) => p.periodo === ultimoPeriodoGlobal) : undefined;
  const totalConciliaciones = periodos.reduce((s, p) => s + p.cuentas, 0);
  const totalConciliadasHistoricas = periodos.reduce((s, p) => s + p.conciliadas, 0);
  const totalDiferenciasHistoricas = periodos.reduce((s, p) => s + p.diferencias, 0);
  const totalPendienteHistorico = periodos.reduce((s, p) => s + p.pendiente, 0);

  const conSaldo = filas.filter((f) => f.saldoActual != null);
  const totalGeneral = conSaldo.reduce((s, f) => s + (f.saldoActual ?? 0), 0);
  const porBanco = Object.entries(
    conSaldo.reduce<Record<string, number>>((acc, f) => {
      acc[f.banco] = (acc[f.banco] ?? 0) + (f.saldoActual ?? 0);
      return acc;
    }, {})
  ).sort((a, b) => b[1] - a[1]);
  const maxBanco = Math.max(1, ...porBanco.map(([, v]) => v));

  const cuentasConDiferencia = filas
    .filter((f) => f.estadoUltimoPeriodo === "CON_DIFERENCIAS" || (f.saldoPendienteActual ?? 0) !== 0)
    .sort((a, b) => Math.abs(b.saldoPendienteActual ?? 0) - Math.abs(a.saldoPendienteActual ?? 0))
    .slice(0, 6);

  const cobertura = filas.length ? cuentasConPeriodo.length / filas.length : 0;
  const tasaUltimoPeriodo = periodoActual?.cuentas ? periodoActual.conciliadas / periodoActual.cuentas : 0;

  // Filtros de texto y banco: aplican a los informes y a la tabla. El de estado solo a la tabla.
  const filasBase = useMemo(() => {
    const texto = filtroTexto.toLowerCase();
    return filas.filter((f) => {
      const coincideTexto = !texto || f.enlace.toLowerCase().includes(texto) || f.banco.toLowerCase().includes(texto) || (f.numeroCuenta ?? "").toLowerCase().includes(texto);
      const coincideBanco = !filtroBanco || f.banco === filtroBanco;
      return coincideTexto && coincideBanco;
    });
  }, [filas, filtroTexto, filtroBanco]);
  const filasFiltradas = filasBase.filter((f) =>
    !filtroEstado || (filtroEstado === "PENDIENTE_CARGA" ? pendiente(f) : f.estadoUltimoPeriodo === filtroEstado)
  );
  const bancosDisponibles = [...new Set(filas.map((f) => f.banco))].sort();
  const filtrosActivos = [filtroTexto, filtroBanco, filtroEstado].filter(Boolean).length;

  // Conciliación a mes vencido: el período de corte es el mes calendario anterior al actual.

  const mesesRango = useMemo(() => listarPeriodos(`${corte.slice(0, 4)}-01`, corte), [corte]);

  const informe = useMemo(() => {
    const detalle = filasBase.map((f) => {
      const mapa = new Map(f.historico.map((h) => [h.periodo, h.estado]));
      const celdas = mesesRango.map((p) => ({ periodo: p, estado: mapa.get(p), aplica: !f.periodoInicio || p >= f.periodoInicio }));
      const estadoCorte = mapa.get(corte);
      const aplicaCorte = !f.periodoInicio || corte >= f.periodoInicio;
      const anterioresPend = celdas.filter((c) => c.aplica && c.periodo !== corte && c.estado !== "CONCILIADA");
      return { f, celdas, estadoCorte, aplicaCorte, anterioresPend };
    });
    const aplicables = detalle.filter((d) => d.aplicaCorte);
    const alDia = aplicables.filter((d) => d.estadoCorte === "CONCILIADA");
    const porConciliar = aplicables
      .filter((d) => d.estadoCorte !== "CONCILIADA")
      .sort((a, b) => b.anterioresPend.length - a.anterioresPend.length || a.f.enlace.localeCompare(b.f.enlace));
    const conDif = aplicables.filter((d) => d.estadoCorte === "CON_DIFERENCIAS" || d.estadoCorte === "PENDIENTE_REVISION").length;
    const sinRegistro = aplicables.filter((d) => !d.estadoCorte).length;
    const conAnteriores = detalle.filter((d) => d.anterioresPend.length > 0).length;
    return { detalle, aplicables, alDia, porConciliar, conDif, sinRegistro, conAnteriores };
  }, [filasBase, mesesRango, corte]);

  if (cargando) return <p className="cargando">Cargando resumen…</p>;

  if (errorCarga) return (
    <div className="banner-advertencia">
      <strong>No fue posible cargar el dashboard.</strong><br />
      {errorCarga}
    </div>
  );

  const tarjeta = (titulo: string, valor: string | number, detalle: string, clase = "", accion?: () => void) => (
    <button
      type="button"
      className={`tarjeta-dashboard ${clase}`}
      onClick={accion}
      style={{ textAlign: "left", width: "100%", cursor: accion ? "pointer" : "default" }}
    >
      <span className="dashboard-kpi-titulo">{titulo}</span>
      <strong className="dashboard-kpi-valor">{valor}</strong>
      <span className="dashboard-kpi-detalle">{detalle}</span>
    </button>
  );

  return (
    <div className="dashboard">
      <div className="dashboard-hero">
        <div>
          <div className="dashboard-eyebrow">CONTROL DE CONCILIACIONES</div>
          <h1>Resumen financiero</h1>
          <p className="ayuda">Saldos y movimientos del último período registrado en cada cuenta.</p>
        </div>
        <div className="dashboard-hero-meta">
          <span className="dashboard-pill">{filas.length} cuentas</span>
          {ultimoPeriodoGlobal && <span className="dashboard-pill">Último período: {nombreMes(ultimoPeriodoGlobal)}</span>}
          {perfil?.rol === "administrador" && <button className="boton-primario" onClick={() => setMostrarNuevaCuenta(true)}>+ Nueva cuenta</button>}
          <button className="boton-primario" onClick={() => navigate("/centro?vista=Carga+masiva")}>Cargar archivos</button>
        </div>
      </div>

      <div className="dashboard-panel" style={{ padding: ".6rem 1rem" }}>
        <button type="button" onClick={() => setMostrarFiltros((v) => !v)} aria-expanded={mostrarFiltros}>
          Filtrar cuentas {mostrarFiltros ? "▴" : "▾"}
          {filtrosActivos > 0 && <span className="dashboard-pill" style={{ marginLeft: ".5rem" }}>{filtrosActivos} activo{filtrosActivos > 1 ? "s" : ""}</span>}
        </button>
        {mostrarFiltros && (
          <div className="dashboard-filtros" style={{ marginTop: ".6rem" }}>
            <input className="filtro-cuentas" type="text" placeholder="Buscar cuenta, banco o número…" value={filtroTexto} onChange={(e) => setFiltroTexto(e.target.value)} />
            <select className="filtro-cuentas" value={filtroBanco} onChange={(e) => setFiltroBanco(e.target.value)}>
              <option value="">Todos los bancos</option>
              {bancosDisponibles.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
            <select className="filtro-cuentas" value={filtroEstado ?? ""} onChange={(e) => setFiltroEstado(e.target.value || null)}>
              <option value="">Todos los estados</option>
              <option value="CONCILIADA">Conciliada</option>
              <option value="CON_DIFERENCIAS">Con diferencias</option>
              <option value="PENDIENTE_REVISION">En revisión</option>
              <option value="PENDIENTE_CARGA">Carga pendiente</option>
            </select>
            {filtrosActivos > 0 && <button onClick={() => { setFiltroTexto(""); setFiltroBanco(""); setFiltroEstado(null); }}>Limpiar filtros</button>}
          </div>
        )}
      </div>

      <div className="dashboard-kpis">
        {tarjeta("Saldo bancario", fmtCOP(totalGeneral), `${conSaldo.length} cuentas con saldo`, "kpi-azul")}
        {tarjeta("Conciliadas", conciliadas, `${porcentaje(conciliadas, exigibles)} del total · último período`, "kpi-verde", () => setFiltroEstado("CONCILIADA"))}
        {tarjeta("Con diferencias", conDiferencias, `${fmtCOP(filas.reduce((s, f) => s + Math.abs(f.saldoPendienteActual ?? 0), 0))} pendientes`, "kpi-rojo", () => setFiltroEstado("CON_DIFERENCIAS"))}
        {tarjeta("En revisión", pendientesRevision, "requieren análisis", "kpi-naranja", () => setFiltroEstado("PENDIENTE_REVISION"))}
        {tarjeta("Sin carga inicial", pendientesCarga.length, "requieren saldo inicial", "kpi-gris", () => setFiltroEstado("PENDIENTE_CARGA"))}
      </div>

      <section className="dashboard-panel">
        <div className="dashboard-panel-cabecera">
          <div>
            <h2>Cierre mensual — {nombreMesLargo(corte)}</h2>
            <p className="ayuda">Las cuentas se concilian a mes vencido: a la fecha debe estar cerrado {nombreMesLargo(corte)}.</p>
          </div>
          <strong className="dashboard-gran-cifra">{porcentaje(informe.alDia.length, informe.aplicables.length)}</strong>
        </div>
        <div className="dashboard-progress">
          <div className="dashboard-progress-ok" style={{ width: `${informe.aplicables.length ? (informe.alDia.length / informe.aplicables.length) * 100 : 0}%` }} />
          <div className="dashboard-progress-dif" style={{ width: `${informe.aplicables.length ? (informe.conDif / informe.aplicables.length) * 100 : 0}%` }} />
        </div>
        <div className="dashboard-mini-grid">
          <div><span>Conciliadas a {mesCorto(corte)}</span><strong>{informe.alDia.length} de {informe.aplicables.length}</strong></div>
          <div><span>Por conciliar</span><strong>{informe.porConciliar.length}</strong></div>
          <div><span>Con diferencias / revisión</span><strong>{informe.conDif}</strong></div>
          <div><span>Con meses anteriores pendientes</span><strong>{informe.conAnteriores}</strong></div>
        </div>

        <h3 style={{ marginTop: "1rem" }}>Cuentas por conciliar ({informe.porConciliar.length})</h3>
        {informe.porConciliar.length === 0 ? <p className="ayuda">Todas las cuentas están conciliadas a {nombreMesLargo(corte)}.</p> : (
          <div style={{ overflow: "auto", maxHeight: "420px" }}>
            <table className="tabla-cuentas">
              <thead><tr><th>Banco</th><th>Cuenta</th><th>{nombreMesLargo(corte)}</th><th>Meses anteriores pendientes</th><th></th></tr></thead>
              <tbody>
                {informe.porConciliar.map(({ f, estadoCorte, anterioresPend }) => (
                  <tr key={f.id}>
                    <td>{f.banco}</td>
                    <td><strong>{f.enlace}</strong>{pendiente(f) && <small style={{ display: "block", color: "var(--gris-500)" }}>Carga inicial pendiente</small>}</td>
                    <td>{estadoCorte ? <span className="badge badge-con_diferencias">{estadoCorte === "PENDIENTE_REVISION" ? "En revisión" : "Con diferencias"}</span> : <span className="badge badge-sin_datos">Sin conciliar</span>}</td>
                    <td>{anterioresPend.length === 0 ? "—" : anterioresPend.map((c) => mesCorto(c.periodo)).join(", ")}</td>
                    <td><Link to={`/cuentas/${f.id}`}>Abrir</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="dashboard-panel">
        <div className="dashboard-panel-cabecera">
          <div>
            <h2>Matriz de conciliación {corte.slice(0, 4)}</h2>
            <p className="ayuda">Estado por cuenta y mes, de enero a {nombreMesLargo(corte)}.</p>
          </div>
          <label style={{ display: "flex", gap: ".4rem", alignItems: "center", fontSize: ".85rem" }}>
            <input type="checkbox" checked={soloConPendientes} onChange={(e) => setSoloConPendientes(e.target.checked)} />
            Solo con meses anteriores pendientes
          </label>
        </div>
        <div className="dashboard-leyenda">
          {Object.entries(ESTILO_CELDA).map(([k, v]) => (
            <span key={k}><b style={{ color: v.color }}>{v.simbolo}</b> {v.titulo}</span>
          ))}
          <span><b style={{ color: "#999" }}>–</b> No aplica (anterior al inicio de la cuenta)</span>
        </div>
        <div style={{ overflow: "auto", maxHeight: "520px" }}>
          <table className="tabla-cuentas">
            <thead>
              <tr>
                <th>Cuenta</th>
                {mesesRango.map((p) => <th key={p} style={{ textAlign: "center", textTransform: "capitalize" }}>{mesCorto(p)}</th>)}
                <th style={{ textAlign: "center" }}>Pend.</th>
              </tr>
            </thead>
            <tbody>
              {informe.detalle
                .filter((d) => !soloConPendientes || d.anterioresPend.length > 0)
                .map(({ f, celdas, anterioresPend, estadoCorte, aplicaCorte }) => (
                  <tr key={f.id}>
                    <td><Link to={`/cuentas/${f.id}`}><strong>{f.enlace}</strong></Link><small style={{ display: "block", color: "var(--gris-500)" }}>{f.banco}</small></td>
                    {celdas.map((c) => {
                      if (!c.aplica) return <td key={c.periodo} title={`${nombreMes(c.periodo)}: no aplica (cuenta conciliable desde ${nombreMes(f.periodoInicio!)})`} style={{ textAlign: "center", background: "#f1f1f1", color: "#aaa" }}>–</td>;
                      const st = c.estado === "CONCILIADA" ? ESTILO_CELDA.CONCILIADA : c.estado ? ESTILO_CELDA.DIFERENCIAS : ESTILO_CELDA.FALTA;
                      return <td key={c.periodo} title={`${nombreMes(c.periodo)}: ${st.titulo}`} style={{ textAlign: "center", background: st.bg, color: st.color, fontWeight: 700 }}>{st.simbolo}</td>;
                    })}
                    <td style={{ textAlign: "center" }}><strong>{anterioresPend.length + (estadoCorte === "CONCILIADA" || !aplicaCorte ? 0 : 1)}</strong></td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="dashboard-grid-principal">
        <section className="dashboard-panel dashboard-panel-grande">
          <div className="dashboard-panel-cabecera">
            <div>
              <h2>Estado de conciliación</h2>
              <p className="ayuda">Distribución del último período disponible.</p>
            </div>
            <strong className="dashboard-gran-cifra">{porcentaje(conciliadas, exigibles)}</strong>
          </div>
          <div className="dashboard-progress">
            <div className="dashboard-progress-ok" style={{ width: `${exigibles ? (conciliadas / exigibles) * 100 : 0}%` }} />
            <div className="dashboard-progress-dif" style={{ width: `${exigibles ? (conDiferencias / exigibles) * 100 : 0}%` }} />
            <div className="dashboard-progress-rev" style={{ width: `${exigibles ? (pendientesRevision / exigibles) * 100 : 0}%` }} />
          </div>
          <div className="dashboard-leyenda">
            <span><i className="dot dot-ok" /> Conciliadas <b>{conciliadas}</b></span>
            <span><i className="dot dot-dif" /> Diferencias <b>{conDiferencias}</b></span>
            <span><i className="dot dot-rev" /> Revisión <b>{pendientesRevision}</b></span>
            <span><i className="dot dot-neutral" /> Sin datos <b>{sinConciliar}</b></span>
          </div>
          {periodoActual && (
            <div className="dashboard-mini-grid">
              <div><span>Período</span><strong>{nombreMes(periodoActual.periodo)}</strong></div>
              <div><span>Cuentas procesadas</span><strong>{periodoActual.cuentas}</strong></div>
              <div><span>Saldo pendiente</span><strong>{fmtCOP(periodoActual.pendiente)}</strong></div>
              <div><span>Tasa de conciliación</span><strong>{porcentaje(periodoActual.conciliadas, periodoActual.cuentas)}</strong></div>
            </div>
          )}
        </section>

        <section className="dashboard-panel">
          <div className="dashboard-panel-cabecera">
            <div>
              <h2>Calidad de cobertura</h2>
              <p className="ayuda">Cuentas que ya tienen al menos un período registrado.</p>
            </div>
            <strong className="dashboard-gran-cifra">{(cobertura * 100).toFixed(0)}%</strong>
          </div>
          <div className="dashboard-circular-simple" style={{ ["--cobertura" as string]: cobertura * 100 }}>
            <div className="dashboard-circular-centro"><strong>{cuentasConPeriodo.length}</strong><span>con histórico</span></div>
          </div>
          <p className="ayuda" style={{ marginTop: ".75rem" }}>{pendientesCarga.length} pendientes de carga inicial y {sinConciliar} sin conciliación registrada.</p>
        </section>
      </div>

      <div className="dashboard-grid-principal">
        <section className="dashboard-panel">
          <div className="dashboard-panel-cabecera">
            <div>
              <h2>Saldo por banco</h2>
              <p className="ayuda">Saldo del último extracto disponible por cuenta.</p>
            </div>
            <strong>{fmtCOP(totalGeneral)}</strong>
          </div>
          {porBanco.length === 0 ? <p className="ayuda">Todavía no hay saldos registrados.</p> : porBanco.map(([banco, monto]) => (
            <div className="dashboard-banco" key={banco}>
              <div className="dashboard-banco-linea"><span>{banco}</span><strong>{fmtCOP(monto)}</strong></div>
              <div className="dashboard-barra"><div style={{ width: `${(monto / maxBanco) * 100}%` }} /></div>
              <small>{porcentaje(monto, totalGeneral)} del saldo total · {filas.filter((f) => f.banco === banco).length} cuentas</small>
            </div>
          ))}
        </section>

        <section className="dashboard-panel">
          <div className="dashboard-panel-cabecera">
            <div>
              <h2>Actividad histórica</h2>
              <p className="ayuda">Períodos y conciliaciones registradas.</p>
            </div>
            <strong>{periodos.length} períodos</strong>
          </div>
          {periodos.length === 0 ? <p className="ayuda">Aún no hay conciliaciones registradas.</p> : (
            <div className="dashboard-periodos">
              {periodos.slice(-6).map((p) => (
                <div key={p.periodo} className="dashboard-periodo">
                  <div className="dashboard-periodo-label">{nombreMes(p.periodo)}</div>
                  <div className="dashboard-periodo-barra"><div style={{ width: `${p.cuentas ? (p.conciliadas / p.cuentas) * 100 : 0}%` }} /></div>
                  <div className="dashboard-periodo-datos"><span>{p.conciliadas}/{p.cuentas} conciliadas</span><span>{p.diferencias} diferencias</span></div>
                </div>
              ))}
            </div>
          )}
          <div className="dashboard-resumen-historico">
            <span><b>{totalConciliaciones}</b> registros de período</span>
            <span><b>{totalConciliadasHistoricas}</b> conciliadas</span>
            <span><b>{totalDiferenciasHistoricas}</b> con diferencias</span>
          </div>
        </section>
      </div>

      {cuentasConDiferencia.length > 0 && (
        <section className="dashboard-panel">
          <div className="dashboard-panel-cabecera">
            <div>
              <h2>Atención prioritaria</h2>
              <p className="ayuda">Cuentas con diferencias o saldo pendiente en el último período.</p>
            </div>
            <span className="dashboard-badge-rojo">{cuentasConDiferencia.length} cuentas</span>
          </div>
          <div className="dashboard-alertas-lista">
            {cuentasConDiferencia.map((f) => (
              <Link to={`/cuentas/${f.id}`} className="dashboard-alerta" key={f.id}>
                <div><strong>{f.enlace}</strong><span>{f.banco} · {f.ultimoPeriodo ? nombreMes(f.ultimoPeriodo) : "sin período"}</span></div>
                <div className="dashboard-alerta-derecha">
                  <strong>{fmtCOP(Math.abs(f.saldoPendienteActual ?? 0))}</strong>
                  <span>{f.estadoUltimoPeriodo === "CON_DIFERENCIAS" ? "Con diferencias" : "Pendiente"}</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {pendientesCarga.length > 0 && (
        <div className="banner-advertencia">
          <strong>{pendientesCarga.length} cuentas</strong> no tienen saldo inicial migrado y requieren carga manual antes de su primera conciliación.
        </div>
      )}

      <section className="dashboard-panel dashboard-cuentas-panel">
        <div className="dashboard-panel-cabecera">
          <div>
            <h2>Control de cuentas</h2>
            <p className="ayuda">Usa "Filtros" (arriba) para filtrar por banco, estado o nombre.</p>
          </div>
          <span className="dashboard-pill">Mostrando {filasFiltradas.length} de {filas.length}</span>
        </div>
        {filtroEstado && <div className="dashboard-filtro-activo">Filtro activo: <strong>{filtroEstado === "PENDIENTE_CARGA" ? "Pendiente de carga" : filtroEstado.replace(/_/g, " ")}</strong> <button onClick={() => setFiltroEstado(null)}>Quitar</button></div>}
        <div style={{ overflowX: "auto" }}>
          <table className="tabla-cuentas">
            <thead><tr><th>Banco</th><th>Cuenta</th><th>Conciliar desde</th><th>Último período</th><th>Saldo</th><th>Diferencia</th><th>Estado</th><th>Acciones</th></tr></thead>
            <tbody>
              {filasFiltradas.map((f) => (
                <tr key={f.id}>
                  <td>{f.banco}</td>
                  <td><strong>{f.enlace}</strong>{f.numeroCuenta && <small style={{ display: "block", color: "var(--gris-500)" }}>{f.numeroCuenta}</small>}</td>
                  <td>{perfil?.rol === "administrador"
                    ? <input type="month" value={f.periodoInicio ?? ""} onChange={(e) => cambiarInicio(f, e.target.value)} title="Vacío = todos los meses del año" />
                    : f.periodoInicio ? nombreMes(f.periodoInicio) : "—"}</td>
                  <td>{f.ultimoPeriodo ? nombreMes(f.ultimoPeriodo) : "—"}</td>
                  <td>{f.saldoActual != null ? fmtCOP(f.saldoActual) : "—"}</td>
                  <td>{f.saldoPendienteActual != null ? fmtCOP(f.saldoPendienteActual) : "—"}</td>
                  <td>{programada(f) ? <span className="badge badge-sin_datos">Inicia en {nombreMes(f.periodoInicio!)}</span> : pendiente(f) ? <span className="badge badge-advertencia">Carga pendiente</span> : <span className={`badge badge-${(f.estadoUltimoPeriodo ?? "sin_datos").toLowerCase()}`}>{f.estadoUltimoPeriodo ?? "Sin conciliar"}</span>}</td>
                  <td>
                    <Link to={`/cuentas/${f.id}`}>Abrir</Link> · <Link to={`/cuentas/${f.id}/historico`}>Histórico</Link>
                    {perfil?.rol === "administrador" && (
                      <> · <button className="boton-enlace boton-peligro" onClick={() => eliminarCuenta(f)}>Archivar</button></>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filasFiltradas.length === 0 && <p className="ayuda">No hay cuentas que coincidan con los filtros.</p>}
      </section>

      <div className="dashboard-footer-metricas">
        <span>Histórico pendiente acumulado: <strong>{fmtCOP(totalPendienteHistorico)}</strong></span>
        <span>Conciliación último período: <strong>{(tasaUltimoPeriodo * 100).toFixed(1)}%</strong></span>
        <span>Última cobertura: <strong>{cuentasConPeriodo.length}/{exigibles}</strong></span>
      </div>

      {mostrarNuevaCuenta && (
        <div className="overlay-modal" onClick={() => setMostrarNuevaCuenta(false)}>
          <div className="modal-vista-previa" onClick={(e) => e.stopPropagation()} style={{ maxWidth: "460px" }}>
            <div className="modal-cabecera"><h3>Nueva cuenta bancaria</h3><button className="modal-cerrar" onClick={() => setMostrarNuevaCuenta(false)}>✕</button></div>
            <div className="modal-cuerpo">
              <p className="ayuda">Queda marcada como pendiente de carga manual hasta que hagas su primera conciliación.</p>
              {errorCuenta && <p className="error">{errorCuenta}</p>}
              <div className="form-usuario" style={{ boxShadow: "none", border: "none", padding: 0 }}>
                <label>Banco<select value={nuevaBanco} onChange={(e) => setNuevaBanco(e.target.value as Banco)}><option value="Agrario">Agrario</option><option value="Davivienda">Davivienda</option><option value="Bancolombia">Bancolombia</option></select></label>
                <label>Nombre de la cuenta<input type="text" placeholder="Ej. 1234-5 Fondo Nuevo" value={nuevaEnlace} onChange={(e) => setNuevaEnlace(e.target.value)} /></label>
                <label>Tipo de recurso<input type="text" placeholder="Ej. Propios" value={nuevaTipoRecurso} onChange={(e) => setNuevaTipoRecurso(e.target.value)} /></label>
                <label>Número de cuenta<input type="text" placeholder="Opcional" value={nuevaNumeroCuenta} onChange={(e) => setNuevaNumeroCuenta(e.target.value)} /></label>
                <label>Conciliar desde (primer mes)<input type="month" value={nuevaPeriodoInicio} onChange={(e) => setNuevaPeriodoInicio(e.target.value)} /></label>
                <label>Formato del extracto<select value={nuevaFormato} onChange={(e) => setNuevaFormato(e.target.value as FormatoExtracto)}><option value="xlsx">Excel (.xlsx)</option><option value="docx">Word (.docx)</option><option value="txt">Texto (.txt)</option></select></label>
              </div>
            </div>
            <div className="modal-pie"><button onClick={() => setMostrarNuevaCuenta(false)}>Cancelar</button><button className="boton-primario" onClick={crearCuenta} disabled={creandoCuenta}>{creandoCuenta ? "Creando…" : "Crear cuenta"}</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
