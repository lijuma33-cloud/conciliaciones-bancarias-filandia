import {esAbonoIntereses,partidaNatural} from "./cierre"
import {comparar,fechaOrigen} from "./control"
import { calcularTotales, centavos as centavosConSigno } from "./totales";
// ══════════════════════════════════════════════════════════════════
// Motor de conciliación.
//
// ORDEN DE CRUCE (siempre el mismo):
//   1) Movimientos del mes, 1 a 1 exactos (mismo signo y valor al centavo).
//   2) Movimientos del mes por suma, SIN tope de cantidad de partidas:
//      un movimiento del extracto = suma de varios del libro, y al revés.
//      Se prueban primero los grupos más pequeños (2, 3, 4…) para que
//      gane la explicación más simple. Hay un presupuesto de cómputo por
//      objetivo (no un tope de partidas) para que nunca se congele.
//   3) Con lo que quede, se buscan cruces contra las PARTIDAS ANTERIORES.
//      Nunca se cruzan solas: quedan como "sugerencias" que el usuario
//      confirma o rechaza. Rechazadas → pasan a clasificación manual.
//   4) Lo no cruzado se clasifica a mano: CBNL/PBNL (en banco, no en
//      libro), CLNB/PLNB (en libro, no en banco).
// ══════════════════════════════════════════════════════════════════
import type {
  Movimiento,
  PartidaAnterior,
  ReglasMatching,
  ResultadoConciliacion,
  EstadoConciliacion,
  SugerenciaCruce,
} from "../types/domain";
import { fmtCOP } from "../utils/normalizacion";

const REGLAS_DEFECTO: ReglasMatching = {
  toleranciaPesos: 1,
  permitirAgrupacion1aN: true,
  normalizarDescripcion: false,
};

type Cruzado = ResultadoConciliacion["cruzados"][number];

const PRESUPUESTO_NODOS = 250_000;
const centavos = (n: number) => Math.round(Math.abs(n) * 100);
const textoMov = (m: Movimiento) => `${m.fecha} — ${m.descripcion} — ${fmtCOP(m.valor)}`;
/** Copia liviana para guardar en Firestore (sin saldo/detalle) y poder revertir. */
const compacto = (m: Movimiento): Movimiento => ({
  id: m.id, fecha: m.fecha, descripcion: m.descripcion, valor: m.valor, matched: false, origen: m.origen,
});

/**
 * Subconjunto de `vals` (centavos, positivos) cuya suma es el objetivo
 * (diferencia < tol), con al menos `minSize` elementos y SIN máximo.
 * Prueba tamaños crecientes; devuelve índices del arreglo original o null.
 */
export function buscarSubconjunto(
  vals: number[], objetivo: number, tol: number, minSize: number, presupuesto = PRESUPUESTO_NODOS
): number[] | null {
  const n = vals.length;
  if (n < minSize || objetivo <= 0) return null;
  const orden = vals.map((_, i) => i).sort((a, b) => vals[b] - vals[a]);
  const v = orden.map((i) => vals[i]);
  const pref = [0];
  for (let i = 0; i < n; i++) pref.push(pref[i] + v[i]);
  if (pref[n] <= objetivo - tol) return null;

  let nodos = 0;
  const elegidos: number[] = [];
  const dfs = (desde: number, faltan: number, resta: number): boolean => {
    if (++nodos > presupuesto) return false;
    if (faltan === 0) return Math.abs(resta) < tol;
    if (n - desde < faltan) return false;
    if (pref[desde + faltan] - pref[desde] <= resta - tol) return false; // ni con los más grandes alcanza
    if (pref[n] - pref[n - faltan] >= resta + tol) return false;         // ni con los más chicos baja
    for (let i = desde; i <= n - faltan; i++) {
      if (i > desde && v[i] === v[i - 1]) continue;
      if (v[i] >= resta + tol) continue;
      elegidos.push(i);
      if (dfs(i + 1, faltan - 1, resta - v[i])) return true;
      elegidos.pop();
      if (nodos > presupuesto) return false;
    }
    return false;
  };
  for (let size = minSize; size <= n; size++) {
    if (dfs(0, size, objetivo)) return elegidos.map((k) => orden[k]);
    if (nodos > presupuesto) return null;
  }
  return null;
}

export function reconciliar(params: {
  cuentaId: string;
  periodo: string;
  movimientosExtracto: Movimiento[];
  movimientosLibro: Movimiento[];
  saldoLibro: number;
  saldoExtracto: number;
  intereses: number;
  previo?:ResultadoConciliacion|null;
  saldoInicialLibro?:number;
  saldoInicialBanco?:number;
  interesesResumen?:number;
  partidasAnteriores: PartidaAnterior[];
  reglas?: Partial<ReglasMatching>;
  creadoPor: string;
  version: number;
}): ResultadoConciliacion {
  const reglas = { ...REGLAS_DEFECTO, ...params.reglas };
  const tol = Math.max(0,Math.min(1,reglas.toleranciaPesos??1));
  // El buscador usa una desigualdad estricta en centavos. Solo admite diferencia cero.
  const tolC = 1;
  const movsInteres = params.movimientosExtracto.filter(esAbonoIntereses);
  const interesesMes = movsInteres.length
    ? movsInteres.reduce((s,m)=>s+centavosConSigno(m.valor),0)/100 : params.intereses;
  const fechaInteres = movsInteres.length ? movsInteres[movsInteres.length - 1].fecha : undefined;

  const extMov = params.movimientosExtracto.filter((m) => !esAbonoIntereses(m)).map((m) => ({ ...m, fecha:fechaOrigen(m.fecha||"",params.periodo), matched: false }));
  const libMov = params.movimientosLibro.map((m) => ({ ...m, matched: false }));
  const partidas = params.partidasAnteriores.map((p) => ({ ...p, matched: false }));

  const cruzados: Cruzado[] = [];

  // ── FASE 1: movimientos del mes, 1 a 1 exactos ───────────────────
  const compatibles=(a:Movimiento,b:Movimiento)=>centavosConSigno(a.valor)===centavosConSigno(b.valor)
  const ambiguos=new Set<Movimiento>()
  function mejor(a:Movimiento,pool:Movimiento[]){
    const lista=pool.filter(b=>compatibles(a,b)).map(b=>({b,...comparar(a,b)})).sort((x,y)=>y.puntos-x.puntos)
    if(lista.length>1 && (lista[0].puntos<3 || lista[0].puntos===lista[1].puntos))return
    return lista[0]?.b
  }
  for(const em of extMov){
    const hit=mejor(em,libMov)
    if(hit && mejor(hit,extMov)===em){

      em.matched = true;
      hit.matched = true;
      cruzados.push({
        motivo:comparar(em,hit).motivo, extractoId: em.id, libroIds: [hit.id],
        extractoFecha: em.fecha, extractoDescripcion: em.descripcion, extractoValor: em.valor,
        libroDescripcion: textoMov(hit),
        extractoMovs: [compacto(em)], libroMovs: [compacto(hit)],
      });
    }
  }

  for(const a of extMov)for(const b of libMov)if(!a.matched&&!b.matched&&compatibles(a,b)){ambiguos.add(a);ambiguos.add(b)}
  // ── FASE 2: movimientos del mes por suma (sin tope de cantidad) ──
  if (reglas.permitirAgrupacion1aN) {
    // 2a) un movimiento del extracto = suma de varios del libro
    const objExt = extMov.filter((m) => !m.matched && !ambiguos.has(m) && centavos(m.valor) > 0).sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
    for (const em of objExt) {
      const sign = Math.sign(em.valor);
      const pool = libMov.filter((lm) => !lm.matched && !ambiguos.has(lm) && Math.sign(lm.valor) === sign && centavos(lm.valor) > 0 && centavos(lm.valor) <= centavos(em.valor) + tolC);
      const idx = buscarSubconjunto(pool.map((m) => centavos(m.valor)), centavos(em.valor), tolC, 2);
      if (!idx) continue;
      const grupo = idx.map((i) => pool[i]);
      em.matched = true;
      grupo.forEach((g) => (g.matched = true));
      cruzados.push({
        motivo:"Suma de "+grupo.length+" registros del libro exacto al centavo", extractoId: em.id, libroIds: grupo.map((g) => g.id),
        extractoFecha: em.fecha, extractoDescripcion: em.descripcion, extractoValor: em.valor,
        libroDescripcion: grupo.map(textoMov).join(" + "),
        extractoMovs: [compacto(em)], libroMovs: grupo.map(compacto),
      });
    }
    // 2b) un movimiento del libro = suma de varios del extracto
    const objLib = libMov.filter((m) => !m.matched && !ambiguos.has(m) && centavos(m.valor) > 0).sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor));
    for (const lm of objLib) {
      const sign = Math.sign(lm.valor);
      const pool = extMov.filter((em) => !em.matched && !ambiguos.has(em) && Math.sign(em.valor) === sign && centavos(em.valor) > 0 && centavos(em.valor) <= centavos(lm.valor) + tolC);
      const idx = buscarSubconjunto(pool.map((m) => centavos(m.valor)), centavos(lm.valor), tolC, 2);
      if (!idx) continue;
      const grupo = idx.map((i) => pool[i]);
      lm.matched = true;
      grupo.forEach((g) => (g.matched = true));
      cruzados.push({
        motivo:"Suma de "+grupo.length+" movimientos del banco exacto al centavo", extractoId: grupo[0].id, extractoIds: grupo.map((g) => g.id), libroIds: [lm.id],
        extractoFecha: grupo[0].fecha,
        extractoDescripcion: grupo.map((g) => g.descripcion).join(" + "),
        extractoValor: grupo.reduce((s, g) => s + g.valor, 0),
        extractoTexto: grupo.map(textoMov).join(" + "),
        libroDescripcion: textoMov(lm),
        extractoMovs: grupo.map(compacto), libroMovs: [compacto(lm)],
      });
    }
  }

  // ── FASE 3: sugerencias contra partidas anteriores ───────────────
  // Nunca se cruzan solas: el usuario confirma cada una.
  const sugerencias: SugerenciaCruce[] = [];

  const lado = (p: PartidaAnterior): "extracto" | "libro" => (p.tipo === "CLNB" || p.tipo === "PLNB" ? "extracto" : "libro");
  const nuevaSug = (partidaIds: string[], movs: Movimiento[], origen: "extracto" | "libro") => {
    sugerencias.push({ id: `sug-${params.periodo}-${sugerencias.length + 1}`, partidaIds, movimientos: movs.map(compacto), origen });
  };

  // No proponer combinaciones de partidas antiguas solo por coincidencia de suma.
  const valorFirmado=(p:PartidaAnterior)=>centavos(p.valorAbsoluto)*(["PLNB","PBNL"].includes(p.tipo)?-1:1)
  for(const pa of partidas){
    const origen=lado(pa)
    const importe=valorFirmado(pa)
    if(!importe||partidas.filter(p=>lado(p)===origen&&valorFirmado(p)===importe).length!==1)continue
    const candidatos=(origen==="extracto"?extMov:libMov).filter(m=>
      !m.matched&&!ambiguos.has(m)&&centavosConSigno(m.valor)===importe)
    if(candidatos.length===1)nuevaSug([pa.id],candidatos,origen)
  }

  // ── FASE 4: clasificar pendientes ────────────────────────────────
  const pendientesExtracto = extMov.filter((m) => !m.matched);
  const pendientesLibro = libMov.filter((m) => !m.matched);
  const partidasNoCruzadas = partidas; // ninguna se cruza sola; las sugeridas siguen contando hasta que se confirmen

  // Los movimientos sin cruzar de ESTE período NO se suman al saldo: quedan
  // como diferencia real hasta que el contador los clasifique (o se confirme
  // una sugerencia). Solo cuentan las partidas ya clasificadas.
  // El interés del mes actual aparece como línea propia (con la fecha del
  // movimiento de intereses del extracto, si existe).
  const partidasFinal = [...partidasNoCruzadas];
  if (centavosConSigno(interesesMes) !== 0) {
    partidasFinal.push({
      id: `rend-actual-${params.periodo}`,
      descripcion: "Intereses acreditados en extracto bancario del período actual",
      tipo: "REND",
      valorAbsoluto: centavosConSigno(interesesMes) / 100,
      matched: false,
      fecha: fechaInteres?fechaOrigen(fechaInteres,params.periodo):undefined,
    });
  }

  const { intereses, saldoPendiente } = calcularTotales({ ...params, partidasConciliatorias: partidasFinal });

  let estado: EstadoConciliacion;
  if (!pendientesExtracto.length&&!pendientesLibro.length&&(saldoPendiente===0||Math.abs(saldoPendiente)<tol)) estado = "CONCILIADA";
  else if (pendientesExtracto.length + pendientesLibro.length + partidasNoCruzadas.length > 0) estado = "CON_DIFERENCIAS";
  else estado = "PENDIENTE_REVISION";

  return {
    cuentaId: params.cuentaId,
    periodo: params.periodo,
    saldoLibro: params.saldoLibro,
    saldoExtracto: params.saldoExtracto,
    intereses,
    libroOriginal:JSON.stringify(params.movimientosLibro.map(({fecha,referencia,descripcion,detalle,valor,saldo})=>({fecha,referencia,descripcion,detalle,valor,saldo}))),
    apertura:{libro:params.saldoInicialLibro,banco:params.saldoInicialBanco,previo:params.previo?{
      version:params.previo.version,ciclo:params.previo.ciclo,libro:params.previo.saldoLibro,
      banco:params.previo.saldoExtracto,ajuste:params.previo.ajusteAproximacion?.valor??0}:undefined},
    diferenciaApertura:params.saldoInicialBanco!=null&&params.saldoInicialLibro!=null?
      calcularTotales({saldoLibro:params.saldoInicialLibro,saldoExtracto:params.saldoInicialBanco,partidasConciliatorias:partidas}).saldoPendiente:undefined,
    toleranciaCierre:tol,
    interesesMes,
    interesesResumen:params.interesesResumen??params.intereses,
    abonosIntereses:movsInteres.map(compacto),
    cruzados,
    partidasCruzadas: [],
    crucesManuales: [],
    sugerencias,
    pendientesExtracto,
    pendientesLibro,
    partidasConciliatorias: partidasFinal,
    saldoPendiente,
    estado,
    version: params.version,
    creadoPor: params.creadoPor,
    creadoEn: new Date().toISOString(),
  };
}

/**
 * Recalcula saldoPendiente y estado tras cualquier ajuste manual. También
 * descarta sugerencias que ya no son válidas (si alguno de sus movimientos
 * o partidas fue usado en otra acción).
 */
export function recalcularSaldoPendiente(r: ResultadoConciliacion, tolerancia = r.toleranciaCierre??1): ResultadoConciliacion {
  const { intereses, saldoPendiente } = calcularTotales(r);

  let estado: EstadoConciliacion;
  if (!r.pendientesExtracto.length&&!r.pendientesLibro.length&&(saldoPendiente===0||Math.abs(saldoPendiente)<tolerancia)) estado = "CONCILIADA";
  else if (r.pendientesExtracto.length + r.pendientesLibro.length + r.partidasConciliatorias.length > 0) estado = "CON_DIFERENCIAS";
  else estado = "PENDIENTE_REVISION";

  const idsPart = new Set(r.partidasConciliatorias.map((p) => p.id));
  const idsExt = new Set(r.pendientesExtracto.map((m) => m.id));
  const idsLib = new Set(r.pendientesLibro.map((m) => m.id));
  const sugerencias = (r.sugerencias ?? []).filter(
    (s) => s.partidaIds.every((id) => idsPart.has(id)) && s.movimientos.every((m) => (s.origen === "extracto" ? idsExt : idsLib).has(m.id))
  );

  return { ...r, intereses, saldoPendiente, estado, sugerencias };
}

// ══════════════════════════════════════════════════════════════════
// Sugerencias: confirmar / rechazar
// ══════════════════════════════════════════════════════════════════

/** Confirma una sugerencia: queda como cruce manual (revertible) y la partida anterior deja de contar. */
export function confirmarSugerencia(r: ResultadoConciliacion, sugId: string, usuario: string): ResultadoConciliacion {
  const s = (r.sugerencias ?? []).find((x) => x.id === sugId);
  if (!s) return r;
  const partidas = r.partidasConciliatorias.filter((p) => s.partidaIds.includes(p.id));
  const idsMov = new Set(s.movimientos.map((m) => m.id));
  const lista = s.origen === "extracto" ? r.pendientesExtracto : r.pendientesLibro;
  const movs = lista.filter((m) => idsMov.has(m.id));
  if (partidas.length !== s.partidaIds.length || movs.length !== s.movimientos.length) return recalcularSaldoPendiente(r);

  const etiqueta = s.origen === "extracto" ? "Banco" : "Libro";
  const elementos = [
    ...movs.map((m) => ({ texto: `${etiqueta}: ${m.fecha} — ${m.descripcion}`, valor: m.valor })),
    ...partidas.map((p) => ({ texto: `Partida anterior (${p.tipo}): ${p.descripcion}`, valor: p.valorAbsoluto })),
  ];
  return recalcularSaldoPendiente({
    ...r,
    pendientesExtracto: s.origen === "extracto" ? r.pendientesExtracto.filter((m) => !idsMov.has(m.id)) : r.pendientesExtracto,
    pendientesLibro: s.origen === "libro" ? r.pendientesLibro.filter((m) => !idsMov.has(m.id)) : r.pendientesLibro,
    partidasConciliatorias: r.partidasConciliatorias.filter((p) => !s.partidaIds.includes(p.id)),
    crucesManuales: [
      ...(r.crucesManuales ?? []),
      {
        id: `cruce-sug-${Date.now()}-${s.id}`,
        elementos,
        usuario,
        fecha: new Date().toISOString(),
        justificacion: "Cruce sugerido por el sistema y confirmado por el usuario",
        sugerido: true,
        snapshot: {
          extracto: s.origen === "extracto" ? movs.map(compacto) : [],
          libro: s.origen === "libro" ? movs.map(compacto) : [],
          partidasQuitadas: partidas.map((p) => ({ ...p })),
          partidasCreadasIds: [],
        },
      },
    ],
    sugerencias: (r.sugerencias ?? []).filter((x) => x.id !== sugId),
  });
}

/** Rechaza una sugerencia: sus movimientos vuelven a la clasificación manual. */
export function rechazarSugerencia(r: ResultadoConciliacion, sugId: string): ResultadoConciliacion {
  return { ...r, sugerencias: (r.sugerencias ?? []).filter((x) => x.id !== sugId) };
}

// ══════════════════════════════════════════════════════════════════
// Revertir cruces (sin volver a empezar)
// ══════════════════════════════════════════════════════════════════

const sinRepetidos = (actuales: Movimiento[], devueltos: Movimiento[]) => {
  const ya = new Set(actuales.map((m) => m.id));
  return [...actuales, ...devueltos.filter((m) => !ya.has(m.id)).map((m) => ({ ...m, matched: false }))];
};

/** Revierte un cruce manual (o sugerencia confirmada): los movimientos vuelven a pendientes y las partidas se restauran. */
export function revertirCruceManual(r: ResultadoConciliacion, cruceId: string): ResultadoConciliacion {
  const cruce = (r.crucesManuales ?? []).find((c) => c.id === cruceId);
  const snap = cruce?.snapshot;
  if (!cruce || !snap) return r;
  const creadas = new Set(snap.partidasCreadasIds);
  const idsActuales = new Set(r.partidasConciliatorias.map((p) => p.id));
  return recalcularSaldoPendiente({
    ...r,
    pendientesExtracto: sinRepetidos(r.pendientesExtracto, snap.extracto),
    pendientesLibro: sinRepetidos(r.pendientesLibro, snap.libro),
    partidasConciliatorias: [
      ...r.partidasConciliatorias.filter((p) => !creadas.has(p.id)),
      ...snap.partidasQuitadas.filter((p) => !idsActuales.has(p.id)),
    ],
    crucesManuales: (r.crucesManuales ?? []).filter((c) => c.id !== cruceId),
  });
}

/** Revierte un cruce automático: sus movimientos vuelven a pendientes (no cambia el saldo; solo los libera). */
export function revertirCruceAutomatico(r: ResultadoConciliacion, indice: number): ResultadoConciliacion {
  const c = r.cruzados[indice];
  if (!c || !c.extractoMovs || !c.libroMovs) return r;
  return recalcularSaldoPendiente({
    ...r,
    cruzados: r.cruzados.filter((_, i) => i !== indice),
    pendientesExtracto: sinRepetidos(r.pendientesExtracto, c.extractoMovs),
    pendientesLibro: sinRepetidos(r.pendientesLibro, c.libroMovs),
  });
}

export function clasificarPorNaturaleza(r:ResultadoConciliacion){
  if(r.sugerencias?.length)throw Error("Confirme o descarte las sugerencias primero.")
  const pendientes=[...r.pendientesExtracto,...r.pendientesLibro]
  return recalcularSaldoPendiente({...r,pendientesExtracto:[],pendientesLibro:[],
    partidasConciliatorias:[...r.partidasConciliatorias,...pendientes.map(m=>partidaNatural(m,r.periodo))]})
}

// Los datos de origen no se vuelven a deducir de la clasificación elegida.
export function originalClasificado(p:PartidaAnterior):Movimiento|undefined {
  if(!p.matched)return
  if(p.clasificacion)return p.clasificacion.original
  // Compatibilidad con las clasificaciones anteriores a la captura de originales.
  const id=p.id.match(/^manual-(E\d+|ext-\d+|L\d+)$/)?.[1]
  if(!id||p.tipo==="REND")return
  return {id,fecha:p.fecha??"",descripcion:p.descripcion,matched:false,
    origen:id.startsWith("L")?"libro":"extracto",
    valor:(p.tipo==="PLNB"||p.tipo==="PBNL"?-1:1)*p.valorAbsoluto}
}

export function revertirClasificacion(r:ResultadoConciliacion,id:string):ResultadoConciliacion {
  const p=r.partidasConciliatorias.find(x=>x.id===id)
  const m=p&&originalClasificado(p)
  if(!m||r.pendientesExtracto.some(x=>x.id===m.id)||r.pendientesLibro.some(x=>x.id===m.id))return r
  const destino=m.origen==="libro"?"pendientesLibro":"pendientesExtracto"
  return recalcularSaldoPendiente({...r,[destino]:[...r[destino],{...m,matched:false}],
    partidasConciliatorias:r.partidasConciliatorias.filter(x=>x.id!==id)})
}

export function cambiarClasificacion(r:ResultadoConciliacion,id:string,tipo:PartidaAnterior["tipo"],motivo:string){
  const partida=r.partidasConciliatorias.find(x=>x.id===id)
  const original=partida&&originalClasificado(partida)
  if(!original||tipo==="REND")return r
  return recalcularSaldoPendiente({...r,partidasConciliatorias:r.partidasConciliatorias.map(p=>p.id!==id?p:
    {...p,tipo,clasificacion:{original,motivo},descripcion:motivo?original.descripcion+" — "+motivo:original.descripcion})})
}
