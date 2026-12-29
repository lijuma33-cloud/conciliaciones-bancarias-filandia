import {Continuidad,Regularizar} from "../components/Continuidad"
import {indicadores} from "../engine/continuidad"
import {filtrarPorTipo} from "../utils/filtroPartidas"
import {detalleImpresion} from "../utils/detalleImpresion"
import {EditorPartida} from "../components/EditorPartida"
import {ContadorCruce} from "../components/ContadorCruce"
import {revertirClasificacion,cambiarClasificacion} from "../engine/reconciliar"
import {Paso} from "../components/Paso"
import {ControlCierre} from "../components/ControlCierre"
import {calcularResto,proyeccion,tipoNatural} from "../engine/cierre"
import {clasificarPorNaturaleza} from "../engine/reconciliar"
import {requiereCarga,ultimoMesVencido} from "../engine/inicio"
import {useRef} from "react"
import {guardarBorrador, recuperar, observarPeriodo} from "../firebase/seguimiento"
import {validar,huella,fechaOrigen} from "../engine/control"
import {versiones,prepararRecuperacion} from "../firebase/datos"
import { useEffect, useState } from "react";
import { useParams, useSearchParams, Link } from "react-router-dom";
import * as XLSX from "xlsx";
import { useAuth } from "../firebase/AuthContext";
import {
  obtenerCuenta, historicoDeCuenta,
  obtenerUltimaConciliacion,
  guardarNuevaVersionConciliacion,
  guardarCuenta,
  borrarConciliacion,
  registrarTrazabilidad,
  periodoAnterior,
} from "../firebase/datos";
import { parseLibroSigam } from "../parsers/parseLibroSigam";
import { parseExtractoBancolombia } from "../parsers/parseExtractoBancolombia";
import { parseExtractoDavivienda, leerTxtLatin1 } from "../parsers/parseExtractoDavivienda";
import { parseExtractoAgrario } from "../parsers/parseExtractoAgrario";
import {
  reconciliar,
  recalcularSaldoPendiente,
  confirmarSugerencia,
  rechazarSugerencia,
  revertirCruceManual,
  revertirCruceAutomatico,
} from "../engine/reconciliar";
import { derivarPartidasAnteriores } from "../engine/partidasAnteriores";
import { exportarConciliacionXlsx, exportarPartidasNoCruzadasXlsx } from "../utils/exportarXlsx";
import { leerConciliacionXlsx } from "../utils/importarConciliacionXlsx";
import { FormatoImpresion, fmtFechaCorta } from "../components/FormatoImpresion";
import {useFirmantes} from "../components/PanelFirmantes"
import { fmtCOP, parseMonto } from "../utils/normalizacion";
import type { Cuenta, ExtractoNormalizado, LibroNormalizado, Movimiento, PartidaAnterior, ResultadoConciliacion } from "../types/domain";

// Máximo de diferencia (en pesos) que se permite ajustar a mano por aproximación.
const LIMITE_AJUSTE = 1000;

const MESES = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"];

/**
 * Las partidas derivadas del mes previo pueden perder la fecha al copiarse;
 * se recupera buscando la original (por id, o por tipo + valor + descripción).
 */
function conFecha(derivadas: PartidaAnterior[], prev: ResultadoConciliacion | null): PartidaAnterior[] {
  if (!prev) return derivadas;
  const orig = prev.partidasConciliatorias;
  return derivadas.map((d) => {
    if (d.fecha) return d;
    const o =
      orig.find((p) => p.id === d.id && p.fecha) ??
      orig.find((p) => p.fecha && p.tipo === d.tipo && Math.abs(p.valorAbsoluto - d.valorAbsoluto) < 0.005 && p.descripcion === d.descripcion);
    return o?.fecha ? { ...d, fecha: o.fecha } : d;
  });
}

export function PaginaCuenta() {
  const { cuentaId } = useParams<{ cuentaId: string }>();
  const [searchParams] = useSearchParams();
  const { perfil } = useAuth();
  const [cuenta, setCuenta] = useState<Cuenta | null>(null);
  const [anio, setAnio] = useState(() => +(searchParams.get("anio") ?? new Date().getFullYear()));
  const [mes, setMes] = useState(() => +(searchParams.get("mes") ?? new Date().getMonth() + 1));
  const [extracto, setExtracto] = useState<ExtractoNormalizado | null>(null);
  const [libro, setLibro] = useState<LibroNormalizado | null>(null);
  // Cuentas sin extracto bancario digital (cuenta.sinExtracto): en vez de
  // subir un archivo, el saldo del banco y los intereses del período se
  // digitan a mano.
  const [saldoExtractoManual, setSaldoExtractoManual] = useState("");
  const [interesesManual, setInteresesManual] = useState("");
  const [advertenciasParseo, setAdvertenciasParseo] = useState<string[]>([]);
  const [partidasAnteriores, setPartidasAnteriores] = useState<PartidaAnterior[]>([]);
  const [previo,guardarPrevio]=useState<ResultadoConciliacion|null>(null)
  const [actual, guardarResultado] = useState<ResultadoConciliacion | null>(null);
  const [edicion,editar]=useState<ResultadoConciliacion|null>(null)
  const resultado=edicion??actual
  const recuperado=useRef<ResultadoConciliacion|null>(null)
  const [guardando, setGuardando] = useState(false);
  const [borrando, setBorrando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leyendo,lectura]=useState(0)
  const [importando, setImportando] = useState(false);
  const [advertenciasImportacion, setAdvertenciasImportacion] = useState<string[]>([]);

  // Conciliación manual: selección en curso
  const [selExtracto, setSelExtracto] = useState<Set<string>>(new Set());
  const [selLibro, setSelLibro] = useState<Set<string>>(new Set());
  const [selPartidas, setSelPartidas] = useState<Set<string>>(new Set());
  const [justificacion, setJustificacion] = useState("");

  // Clasificación manual de una diferencia como partida conciliatoria
  const [claseTipo, setClaseTipo] = useState<Record<string, PartidaAnterior["tipo"]>>({});
  const [claseMotivo, setClaseMotivo] = useState<Record<string, string>>({});

  // Agregar a mano una partida conciliatoria de un mes anterior que por
  // algún motivo no quedó cargada automáticamente (p. ej. una diferencia
  // real de un período viejo que nunca se clasificó en su momento).
  const [nuevaPartidaTipo, setNuevaPartidaTipo] = useState<PartidaAnterior["tipo"] | "">("");
  const [fechaManual,fechaPartida]=useState("")
  const [nuevaPartidaDescripcion, setNuevaPartidaDescripcion] = useState("");
  const [nuevaPartidaValor, setNuevaPartidaValor] = useState("");

  const {firmantes,error:errorFirmas}=useFirmantes()
  const [mostrarVistaPrevia, setMostrarVistaPrevia] = useState(false);

  const periodo = `${anio}-${String(mes).padStart(2, "0")}`;

  const [sinHistorico,setSinHistorico]=useState(false)
  const pasos=useRef<HTMLFieldSetElement>(null)
  function desplegarPasos(abiertos:boolean){
    pasos.current?.querySelectorAll<HTMLDetailsElement>("details.paso").forEach(p=>{p.open=abiertos})
  }
  const [cargandoPeriodo,cargar]=useState(true)
  const [base,guardarBase]=useState<ResultadoConciliacion|null>(null)
  const [borrador,setBorrador]=useState<ResultadoConciliacion|null>(null)
  const [soloIndividuales,soloExactos]=useState(false)
  const [filtro,filtrar]=useState("")
  const [mensaje,avisar]=useState("")
  const [hashes,hash]=useState({libro:"",extracto:""})
  const [hist,historial]=useState<ResultadoConciliacion[]>([])
  const clave=[perfil?.uid,cuentaId,periodo].join(":")
  const cola=useRef({revision:null as string|null,pendiente:Promise.resolve(),clave})
  const [conflicto,alertaVersion]=useState(false)
  const [listo,habilitar]=useState(false)
  function setResultado(valor:ResultadoConciliacion|null){
    if(valor&&(edicion||bloqueado&&valor!==base))return
    guardarResultado(valor)
  }
  const bloqueado=!!base?.verificado||["Aprobada","Cerrada"].includes(base?.etapa||"")
  const visible=(m:Movimiento)=>[m.fecha,m.descripcion,m.detalle,m.valor].join(" ").toLowerCase().includes(filtro.toLowerCase())
  useEffect(()=>{
    if(!edicion && resultado!==recuperado.current && resultado && resultado!==base && resultado.cuentaId===cuentaId && resultado.periodo===periodo&&!bloqueado){
      const trabajo=cola.current
      if(!perfil||!listo||trabajo.clave!==clave)return
      avisar("Cambios pendientes de guardar")
      trabajo.pendiente=trabajo.pendiente.then(async()=>{
        trabajo.revision=await guardarBorrador(perfil.uid,{...resultado,ciclo:base?.ciclo},base?.version??0,trabajo.revision)
        if(trabajo===cola.current)avisar("Copia automática · "+new Date().toLocaleTimeString())
      }).catch(e=>{if(trabajo===cola.current)avisar("No se pudo actualizar la copia automática. "+String(e))})
    }
  },[resultado,clave,base,bloqueado,listo])
  useEffect(()=>{
    if(!cuentaId||cargandoPeriodo||guardando||borrando)return
    return observarPeriodo(cuentaId,periodo,(v,ciclo)=>alertaVersion(base?(v!==base.version||ciclo!==(base.ciclo??"inicial")):v>0))
  },[cuentaId,periodo,base,cargandoPeriodo,guardando,borrando])
  useEffect(()=>{
    function tecla(e:KeyboardEvent){if(e.ctrlKey&&e.key==="s"){e.preventDefault();if(!guardando&&!bloqueado&&!borrador&&!conflicto&&!cargandoPeriodo)void guardar()}}
    window.addEventListener("keydown",tecla)
    return ()=>{window.removeEventListener("keydown",tecla)}
  })
  useEffect(() => {
    if (!cuentaId) return;
    setSinHistorico(false)
    obtenerCuenta(cuentaId).then(async c=>{setCuenta(c);if(c&&requiereCarga(c,false,ultimoMesVencido()))setSinHistorico((await historicoDeCuenta(cuentaId)).length===0);if(!c)setError("Cuenta no disponible. Consulte la papelera.")}).catch(e=>setError(String(e)));
  }, [cuentaId]);

  // Al entrar a la cuenta o cambiar de año/mes: si ese período ya tiene
  // una conciliación guardada (hecha en el sistema o migrada del
  // Seguimiento 2026), se carga y se muestra directamente — antes había
  // que subir los archivos de nuevo aunque el mes ya estuviera hecho.
  useEffect(() => {
    if (!cuentaId) return;
    let activo=true;cargar(true);habilitar(false);alertaVersion(false)
    const trabajo={revision:null as string|null,pendiente:Promise.resolve(),clave}
    cola.current=trabajo
    filtrarTipos({});fechaPartida("");setMostrarVistaPrevia(false);setClaseTipo({});setClaseMotivo({});setJustificacion("");setAdvertenciasParseo([]);setAdvertenciasImportacion([])
    guardarPrevio(null);editar(null);recuperado.current=null;guardarBase(null);setResultado(null);setBorrador(null);historial([]);avisar("");filtrar("");setError(null)
    setSelLibro(new Set());setSelExtracto(new Set());setSelPartidas(new Set());setPartidasAnteriores([])
    setExtracto(null);setLibro(null);hash({libro:"",extracto:""});setSaldoExtractoManual("");setInteresesManual("")
    const periodoBuscado = `${anio}-${String(mes).padStart(2, "0")}`;
    Promise.all([obtenerUltimaConciliacion(cuentaId, periodoBuscado),obtenerUltimaConciliacion(cuentaId,periodoAnterior(periodoBuscado))]).then(([r,prev])=>{
      if(!activo)return
      guardarPrevio(prev);guardarBase(r);guardarResultado(r)
      if(perfil)recuperar(perfil.uid,cuentaId,periodoBuscado,r?.ciclo).then(d=>{
        if(!activo)return
        trabajo.revision=d?.revision??null
        if(d && d.base===(r?.version??0)&&!r?.verificado&&!['Cerrada','Aprobada'].includes(r?.etapa||'')){
          if(!r){
            recuperado.current=d.r;guardarResultado(d.r)
            avisar("Copia recuperada. Pulse Guardar conciliación para registrar los cambios.")
          }else setBorrador(d.r)
        }
        else if(d)avisar("Hay un borrador anterior en Gestión. Descárguelo antes de comenzar otro.")
        habilitar(!d||d.base===(r?.version??0));cargar(false)
      }).catch(e=>{if(activo){cargar(false);avisar("Borradores no disponibles. "+String(e))}})
      setExtracto(null);
      setLibro(null);
      setPartidasAnteriores(conFecha(derivarPartidasAnteriores(prev),prev))
    }).catch(e=>{if(activo)setError(String(e))});
    return ()=>{activo=false}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cuentaId, anio, mes]);

  async function onArchivoExtracto(file: File) {
    if (!cuenta) return;
    setError(null);
    try {
      lectura(n=>n+1);setExtracto(null);const h=await huella(file);hash(x=>({...x,extracto:h}))
      if (cuenta.banco!=="Agrario" && cuenta.formatoExtracto === "xlsx") {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: "array" });
        setExtracto(parseExtractoBancolombia(wb));
        setAdvertenciasParseo([]);
      } else if (cuenta.formatoExtracto === "txt") {
        const texto = await leerTxtLatin1(file);
        setExtracto(parseExtractoDavivienda(texto));
        setAdvertenciasParseo([]);
      } else {
        const { extracto: ext, advertencias } = await parseExtractoAgrario(file);
        setExtracto(ext);
        setAdvertenciasParseo(advertencias.map((a) => a.mensaje));
      }
    } catch (e) {
      setError(`No se pudo leer el extracto: ${(e as Error).message}`);
    } finally {lectura(n=>n-1)}
  }

  async function onArchivoLibro(file: File) {
    lectura(n=>n+1);setLibro(null);
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array" });
      setLibro(null);const h=await huella(file);hash(x=>({...x,libro:h}));setLibro(parseLibroSigam(wb));
    } catch (e) {
      setError(`No se pudo leer el libro contable: ${(e as Error).message}`);
    } finally {lectura(n=>n-1)}
  }

  async function ejecutarConciliacion() {
    if (!cuenta || !libro || !perfil) return;
    if (cuenta.sinExtracto) {
      if (saldoExtractoManual.trim() === "") return;
    } else if (!extracto) {
      return;
    }
    setError(null);
    const anterior=base;
    const tarea=cola.current;
    try{
      const ultima=await obtenerUltimaConciliacion(cuenta.id,periodoAnterior(periodo))
      if(ultima?.version!==previo?.version||ultima?.ciclo!==previo?.ciclo)throw Error("El cierre anterior cambió. Guarde su trabajo y vuelva a abrir el período.")
      const avisos=validar(cuenta,periodo,libro,cuenta.sinExtracto?null:extracto,previo)
      if(previo?.ajusteAproximacion?.valor)avisos.push("Ajuste previo "+fmtCOP(previo.ajusteAproximacion.valor)+". Revise su efecto en la apertura.")
      if(tarea!==cola.current)return
      if(anterior?.archivos?.some(h=>h&&Object.values(hashes).includes(h)))avisos.push("Archivo ya usado en la última versión")
      if(!confirm([...avisos,...advertenciasParseo,"Confirme que el libro corresponde a "+cuenta.enlace+" · "+periodo].join("\n")))return
    }catch(e){setError(String(e));return}
    const version = (anterior?.version ?? 0) + 1;

    const res = reconciliar({
      previo,
      cuentaId: cuenta.id,
      periodo,
      movimientosExtracto: cuenta.sinExtracto ? [] : extracto!.movimientos,
      movimientosLibro: libro.movimientos,
      saldoLibro: libro.saldoFinal,
      saldoExtracto: cuenta.sinExtracto ? parseMonto(saldoExtractoManual) : extracto!.saldoActual,
      intereses: cuenta.sinExtracto ? parseMonto(interesesManual || "0") : extracto!.intereses,
      saldoInicialBanco:cuenta.sinExtracto?undefined:extracto!.saldoAnterior,
      saldoInicialLibro:libro.saldoAnterior,
      interesesResumen:cuenta.sinExtracto?undefined:extracto!.interesesResumen,
      partidasAnteriores, // ya cargadas al entrar al período + las agregadas a mano
      reglas: soloIndividuales?{...cuenta.reglasMatching,permitirAgrupacion1aN:false}:cuenta.reglasMatching,
      creadoPor: perfil.uid,
      version,
    });
    setSelLibro(new Set());setSelExtracto(new Set());setSelPartidas(new Set());setClaseTipo({});setClaseMotivo({});filtrar("");
    setResultado({...res,archivos:Object.values(hashes).filter(Boolean)});
  }

  /**
   * Importa un Excel de conciliación ya hecho (una hoja, formato del
   * Seguimiento) como resultado de ESTE cuenta/período. La diferencia se
   * recalcula con la fórmula real (no se confía en la del Excel). Queda
   * en pantalla para revisar; se guarda con "Guardar conciliación" como
   * versión nueva (nunca sobrescribe una versión anterior).
   */
  async function onArchivoImportacion(file: File) {
    if (!cuenta || !perfil) return;
    setError(null);
    setAdvertenciasImportacion([]);
    setImportando(true);
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array" });
      const imp = leerConciliacionXlsx(wb, anio, mes);
      const anterior = await obtenerUltimaConciliacion(cuenta.id, periodo);
      const res = recalcularSaldoPendiente({
        cuentaId: cuenta.id,
        periodo,
        saldoLibro: imp.saldoLibro,
        saldoExtracto: imp.saldoExtracto,
        intereses: 0,
        cruzados: [],
        partidasCruzadas: [],
        crucesManuales: [],
        pendientesExtracto: [],
        pendientesLibro: [],
        partidasConciliatorias: imp.partidas,
        saldoPendiente: 0,
        estado: "PENDIENTE_REVISION",
        version: (anterior?.version ?? 0) + 1,
        creadoPor: perfil.uid,
        creadoEn: new Date().toISOString(),
        importada: true,
      });
      const adv = [...imp.advertencias];
      if (Math.abs(res.saldoPendiente) >= 1) {
        adv.push(
          `Con la fórmula real la diferencia es ${fmtCOP(res.saldoPendiente)}` +
            (imp.diferenciaOriginal != null ? ` (el Excel certificaba ${fmtCOP(imp.diferenciaOriginal)})` : "") +
            ". Revisa el Excel antes de guardar."
        );
      }
      setAdvertenciasImportacion(adv);
      setExtracto(null);
      setLibro(null);
      setResultado(res);
    } catch (e) {
      setError(`No se pudo importar el Excel: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setImportando(false);
    }
  }

  /**
   * Ajuste MANUAL por aproximación: absorbe una diferencia mínima (hasta
   * LIMITE_AJUSTE pesos) como una línea visible "Ajuste por aproximación"
   * en el formato impreso, para que la diferencia quede en $0. Si ya
   * había un ajuste, se acumula.
   */
  function ajustarDiferenciaMinima() {
    if (!resultado || !perfil) return;
    const dif = resultado.saldoPendiente;
    if (Math.abs(dif) < 0.005 || Math.abs(dif) > LIMITE_AJUSTE) return;
    const actual = resultado.ajusteAproximacion?.valor ?? 0;
    setResultado(
      recalcularSaldoPendiente({
        ...resultado,
        ajusteAproximacion: {
          valor: Math.round((actual - dif) * 100) / 100,
          usuario: perfil.nombre,
          fecha: new Date().toISOString(),
        },
      })
    );
  }

  function quitarAjusteAproximacion() {
    if (!resultado) return;
    setResultado(recalcularSaldoPendiente({ ...resultado, ajusteAproximacion: undefined }));
  }

  /** Solo el administrador: marca/desmarca una cuenta como "sin extracto bancario digital". */
  async function toggleSinExtracto() {
    if (!cuenta || !perfil || perfil.rol !== "administrador") return;
    const actualizada: Cuenta = { ...cuenta, sinExtracto: !cuenta.sinExtracto };
    await guardarCuenta(actualizada);
    setCuenta(actualizada);
  }

  function toggleSelExtracto(id: string) {
    setSelExtracto((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelLibro(id: string) {
    setSelLibro((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelPartida(id: string) {
    setSelPartidas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /**
   * Cruza a mano cualquier combinación de movimientos pendientes
   * (banco y/o libro) con partidas anteriores que el sistema no cruzó
   * solo, o con otros pendientes del mismo lado — no solo banco contra
   * libro como antes. Si se incluye una partida anterior, se quita de
   * partidasConciliatorias (deja de contar en el saldo pendiente, igual
   * que si el motor la hubiera cruzado en FASE 1); los movimientos solo
   * dejan trazabilidad (no cambian el saldo, ya estaban en los totales).
   */
  /**
   * Calcula el efecto de cruzar la selección actual. Cada lado se suma con
   * signo (+ ingreso / − egreso). Partidas: CBNL, PBNL y REND están del lado
   * BANCO (esperan su registro en libros); CLNB y PLNB del lado LIBRO.
   * Si un lado es mayor que el otro, el excedente queda como partida
   * conciliatoria del lado mayor: banco + → CBNL (o REND si ese lado son solo
   * rendimientos), banco − → PBNL, libro + → CLNB, libro − → PLNB.
   */
  function calcularCruceSeleccion() {
    if (!resultado) return null;
    const movsExtracto = resultado.pendientesExtracto.filter((m) => selExtracto.has(m.id));
    const movsLibro = resultado.pendientesLibro.filter((m) => selLibro.has(m.id));
    const partidas = resultado.partidasConciliatorias.filter((p) => selPartidas.has(p.id));

    return calcularResto(movsExtracto,movsLibro,partidas);
  }

  const dialogoPartida=useRef<HTMLDialogElement>(null)
  const ayudaManual=useRef<HTMLDialogElement>(null)
  const dialogoSaldo=useRef<HTMLDialogElement>(null)
  function confirmarCruceManual(lado?:"banco"|"libro") {
    if (!resultado || !perfil) return;
    if(bloqueado||guardando||conflicto)return
    const total = selExtracto.size + selLibro.size + selPartidas.size;
    if (total < 2) return;
    const calc = calcularCruceSeleccion();
    if (!calc||calc.cantidad<2||calc.cantidad!==total){
      setError("La selección cambió. Limpia la selección y vuelve a marcar las partidas.")
      return
    }
    if(calc.restante&&!lado){
      dialogoSaldo.current?.showModal()
      return
    }
    dialogoSaldo.current?.close()
    setError(null)
    const {movsExtracto,movsLibro,partidas}=calc
    const restante=lado==="libro"&&calc.alternativa?calc.alternativa:calc.restante

    const elementos = [
      ...movsExtracto.map((m) => ({ texto: `Banco: ${m.fecha} — ${m.descripcion}`, valor: m.valor })),
      ...movsLibro.map((m) => ({ texto: `Libro: ${m.fecha} — ${m.descripcion}`, valor: m.valor })),
      ...partidas.map((p) => ({ texto: `Partida anterior (${p.tipo}): ${p.descripcion}`, valor: p.valorAbsoluto })),
    ];
    const ahora = Date.now();
    const just = justificacion.trim();
    // Fecha de la partida restante: la del último movimiento del lado mayor (o la de una partida anterior).
    const movsLadoMayor = restante && (restante.tipo === "CBNL" || restante.tipo === "PBNL" || restante.tipo === "REND") ? movsExtracto : movsLibro;
    const fechaSaldo=movsLadoMayor[movsLadoMayor.length-1]?.fecha||partidas.find(p=>p.fecha&&["CBNL","PBNL","REND"].includes(p.tipo)===(movsLadoMayor===movsExtracto))?.fecha
    const fechaResto=fechaSaldo?fechaOrigen(fechaSaldo,periodo):undefined
    const partidasNuevas: PartidaAnterior[] = restante
      ? [{
          id: `manual-resto-${ahora}`,
          descripcion: `Saldo restante de cruce manual${just ? ` — ${just}` : ""}`,
          tipo: restante.tipo,
          valorAbsoluto: restante.valor,
          matched: true, // ya clasificada; no vuelve a ofrecerse para cruce manual
          fecha: fechaResto,
        }]
      : [];
    if (restante) elementos.push({ texto: `Saldo restante → partida ${restante.tipo}`, valor: restante.valor });

    editar(null)
    guardarResultado(
      recalcularSaldoPendiente({
        ...resultado,
        pendientesExtracto: resultado.pendientesExtracto.filter((m) => !selExtracto.has(m.id)),
        pendientesLibro: resultado.pendientesLibro.filter((m) => !selLibro.has(m.id)),
        partidasConciliatorias: [
          ...resultado.partidasConciliatorias.filter((p) => !selPartidas.has(p.id)),
          ...partidasNuevas,
        ],
        crucesManuales: [
          ...(resultado.crucesManuales??[]),
          {
            id: `manual-cruce-${ahora}`,
            elementos,
            usuario: perfil.nombre,
            fecha: new Date().toISOString(),
            justificacion: just || undefined,
            // Copia de lo cruzado para poder revertir el cruce sin volver a empezar.
            snapshot: {
              extracto: movsExtracto.map((m) => ({ ...m, matched: false })),
              libro: movsLibro.map((m) => ({ ...m, matched: false })),
              partidasQuitadas: partidas.map((p) => ({ ...p })),
              partidasCreadasIds: partidasNuevas.map((p) => p.id),
            },
          },
        ],
      })
    );
    setSelExtracto(new Set());
    setSelLibro(new Set());
    setSelPartidas(new Set());
    setJustificacion("");
  }

  /** Clasifica manualmente una diferencia pendiente como partida conciliatoria, con motivo. */
  function clasificarComoPartida(mov: Movimiento, origen: "extracto" | "libro") {
    if (!resultado||edicion) return;
    const tipoElegido = claseTipo[mov.id]??tipoNatural(mov);
    if (!tipoElegido) return;
    if(tipoElegido!==tipoNatural(mov)&&!confirm("Por el origen y signo del movimiento corresponde "+tipoNatural(mov)+". ¿Desea usar "+tipoElegido+"? Esto cambia el saldo."))return;
    const motivo = (claseMotivo[mov.id] ?? "").trim();

    const nuevaPartida: PartidaAnterior = {
      id: `manual-${mov.id}`,
      clasificacion:{original:{...mov},motivo},
      descripcion: motivo ? `${mov.descripcion} — ${motivo}` : mov.descripcion,
      tipo: tipoElegido,
      valorAbsoluto: Math.abs(mov.valor),
      matched: true, // ya resuelta por esta clasificación; no vuelve a ofrecerse para cruce manual
      fecha: fechaOrigen(mov.fecha,periodo),
    };

    setResultado(
      recalcularSaldoPendiente({
        ...resultado,
        pendientesExtracto: origen === "extracto" ? resultado.pendientesExtracto.filter((m) => m.id !== mov.id) : resultado.pendientesExtracto,
        pendientesLibro: origen === "libro" ? resultado.pendientesLibro.filter((m) => m.id !== mov.id) : resultado.pendientesLibro,
        partidasConciliatorias: [...resultado.partidasConciliatorias, nuevaPartida],
      })
    );
    const desmarcar=origen==="extracto"?setSelExtracto:setSelLibro
    desmarcar(prev=>{const ids=new Set(prev);ids.delete(mov.id);return ids})
    setClaseTipo((p) => { const n = { ...p }; delete n[mov.id]; return n; });
    setClaseMotivo((p) => { const n = { ...p }; delete n[mov.id]; return n; });
  }

  /**
   * Agrega manualmente una partida conciliatoria de un mes anterior que
   * por algún motivo no se cargó sola (mes anterior con un error, una
   * partida vieja que se quedó fuera, etc.) — ANTES de ejecutar la
   * conciliación, para que el motor también la tome en cuenta e intente
   * cruzarla contra los movimientos de este mes (igual que las demás
   * partidas anteriores). Si no cruza, queda como partida conciliatoria
   * pendiente para el mes siguiente.
   */
  function agregarPartidaAnteriorManual() {
    if (!nuevaPartidaTipo||!fechaManual||!nuevaPartidaDescripcion.trim()) return;
    const valor = Math.abs(parseMonto(nuevaPartidaValor));
    if (!valor) return;

    const nuevaPartida: PartidaAnterior = {
      id: `manual-anterior-${Date.now()}`,fecha:fechaManual||undefined,
      descripcion: nuevaPartidaDescripcion.trim() || "Partida anterior agregada manualmente",
      tipo: nuevaPartidaTipo,
      valorAbsoluto: valor,
      matched: false,
    };

    setPartidasAnteriores((prev) => [...prev, nuevaPartida]);
    setNuevaPartidaTipo("");
    setNuevaPartidaDescripcion("");fechaPartida("");
    setNuevaPartidaValor("");
  }

  /** Quita una partida anterior agregada a mano (antes de ejecutar la conciliación). */
  function quitarPartidaAnteriorManual(id: string) {
    setPartidasAnteriores((prev) => prev.filter((p) => p.id !== id));
  }

  const OPCIONES_TIPO: { value: PartidaAnterior["tipo"]; label: string }[] = [
    { value: "CLNB", label: "Consignaciones en libros y no bancos" },
    { value: "CBNL", label: "Consignaciones en bancos y no libros" },
    { value: "PLNB", label: "Pagos en libros y no bancos" },
    { value: "PBNL", label: "Pagos en bancos y no libros" },
  ];

  // Tipos para la partida anterior manual: incluye Rendimientos financieros.
  const OPCIONES_TIPO_ANTERIOR: { value: PartidaAnterior["tipo"]; label: string }[] = [
    ...OPCIONES_TIPO,
    { value: "REND", label: "Rendimientos financieros pendientes de registrar en libros" },
  ];

  // Partidas anteriores que el motor no logró cruzar solo (matched:
  // false) — candidatas a cruzarse a mano con un movimiento pendiente.
  // Las que ya vienen de "Clasificar como partida" quedan con
  // matched: true (ya están resueltas) y no aparecen aquí.
  // Lo que está en una sugerencia pendiente se decide ahí (confirmar o rechazar);
  // al rechazar, vuelve a las tablas de clasificación manual.
  const [tiposFiltro,filtrarTipos]=useState<Record<string,string>>({})
  function tablaPorTipo<T,>(nombre:string,filas:T[],tipos:(fila:T)=>string[],marcar?:(visibles:T[])=>void){
    const elegido=tiposFiltro[nombre]||""
    const {visibles,cantidades}=filtrarPorTipo(filas,elegido,tipos)
    const opciones=[{value:"",label:"Todos los tipos"},...OPCIONES_TIPO_ANTERIOR,{value:"Sin tipo",label:"Sin información de tipo"}]
    const control=<div className="filtro-partidas no-imprimir" role="group" aria-label={"Filtrar por tipo en "+nombre}>
      <strong>Tipo</strong>
      {opciones.filter(o=>!o.value||cantidades.has(o.value)||o.value===elegido).map(o=>{
        const aplicar=()=>filtrarTipos(prev=>({...prev,[nombre]:o.value}))
        // El filtro sigue disponible en el fieldset de solo lectura.
        return <span key={o.value} role="button" tabIndex={0} title={o.label} aria-pressed={elegido===o.value}
          onClick={aplicar} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();aplicar()}}}>
          {o.value||"Todos"} ({o.value?cantidades.get(o.value)??0:filas.length})
        </span>
      })}
      {marcar&&!bloqueado&&<button type="button" disabled={!visibles.length} onClick={()=>marcar(visibles)}>Marcar visibles</button>}
      <small aria-live="polite">{visibles.length?visibles.length+" de "+filas.length:"Sin coincidencias"}</small>
    </div>
    return {control,visibles}
  }
  const sugerencias = resultado?.sugerencias ?? [];
  const idsPartidaSugerida = new Set(sugerencias.flatMap((s) => s.partidaIds));
  const idsMovSugerido = new Set(sugerencias.flatMap((s) => s.movimientos.map((m) => m.id)));
  const pendientesExtractoManual = resultado?.pendientesExtracto.filter((m) => !idsMovSugerido.has(m.id)) ?? [];
  const pendientesLibroManual = resultado?.pendientesLibro.filter((m) => !idsMovSugerido.has(m.id)) ?? [];
  const partidasDisponibles = resultado?.partidasConciliatorias.filter((p) => !p.matched && !idsPartidaSugerida.has(p.id)) ?? [];
  const hayPorClasificar = pendientesExtractoManual.length > 0 || pendientesLibroManual.length > 0 || partidasDisponibles.length > 0;

  const porPartida=(p:PartidaAnterior)=>[p.tipo]
  const porMovimiento=(m:Movimiento)=>[claseTipo[m.id]||tipoNatural(m)]
  const nuevasAnteriores=partidasAnteriores.filter(p=>p.id.startsWith("manual-anterior-"))
  const sinCruzar=tablaPorTipo("anteriores sin cruzar",partidasDisponibles,porPartida,filas=>setSelPartidas(prev=>new Set([...prev,...filas.map(p=>p.id)])))
  const registradas=tablaPorTipo("registradas",resultado?.partidasConciliatorias??[],porPartida)
  const bancoFiltrado=tablaPorTipo("banco",pendientesExtractoManual.filter(visible),porMovimiento,mostrarVistaPrevia?undefined:filas=>setSelExtracto(prev=>new Set([...prev,...filas.map(m=>m.id)])))
  const libroFiltrado=tablaPorTipo("libro",pendientesLibroManual.filter(visible),porMovimiento,mostrarVistaPrevia?undefined:filas=>setSelLibro(prev=>new Set([...prev,...filas.map(m=>m.id)])))
  const tiposPorId=new Map([...partidasAnteriores,...(resultado?.partidasConciliatorias??[])].map(p=>[p.id,p.tipo]))
  const tiposIds=(ids:string[])=>ids.map(id=>tiposPorId.get(id)||"Sin tipo")
  const sugeridas=tablaPorTipo("sugerencias",sugerencias,s=>tiposIds(s.partidaIds))
  const cruzadas=tablaPorTipo("anteriores cruzadas",resultado?.partidasCruzadas??[],p=>tiposIds([p.partidaId]))
  const manuales=tablaPorTipo("cruces manuales",resultado?.crucesManuales??[],c=>{
    const snap=c.snapshot
    return snap?[...snap.partidasQuitadas.map(p=>p.tipo),...tiposIds(snap.partidasCreadasIds),
      ...snap.extracto.map(tipoNatural),...snap.libro.map(tipoNatural)]:[]
  })
  const automaticos=tablaPorTipo("cruces del mes",(resultado?.cruzados??[]).map((c,i)=>({c,i})),
    ({c})=>[...(c.extractoMovs??[]),...(c.libroMovs??[])].map(tipoNatural))

  function aceptarSugerencia(id: string) {
    if (!resultado || !perfil) return;
    setResultado(confirmarSugerencia(resultado, id, perfil.nombre));
  }
  function aceptarSugerenciasVisibles() {
    if (!resultado || !perfil) return;
    let r = resultado;
    for (const s of sugeridas.visibles) r = confirmarSugerencia(r, s.id, perfil.nombre);
    setResultado(r);
  }
  function descartarSugerencia(id: string) {
    if (!resultado) return;
    setResultado(rechazarSugerencia(resultado, id));
  }
  function limpiarSeleccion(){
    editar(null);setSelExtracto(new Set());setSelLibro(new Set());setSelPartidas(new Set());setJustificacion("");setError(null)
  }
  function editarCruceManual(id:string){
    if(!resultado||edicion||bloqueado)return
    const cm=resultado.crucesManuales.find(c=>c.id===id)
    const snap=cm?.snapshot
    if(!snap)return
    if((selExtracto.size+selLibro.size+selPartidas.size)>0&&!confirm("¿Reemplazar la selección actual por los elementos del cruce?"))return
    editar(revertirCruceManual(resultado,id))
    setSelExtracto(new Set(snap.extracto.map(m=>m.id)))
    setSelLibro(new Set(snap.libro.map(m=>m.id)))
    setSelPartidas(new Set(snap.partidasQuitadas.map(p=>p.id)))
    setJustificacion(cm.justificacion??"");filtrar("");filtrarTipos({})
    requestAnimationFrame(()=>{
      pasos.current?.querySelectorAll<HTMLDetailsElement>(".pendientes > details.paso").forEach(d=>d.open=true)
      pasos.current?.querySelector(".zona-manual")?.scrollIntoView({block:"center"})
    })
  }
  function deshacerCruceManual(id: string) {
    if (!resultado) return;
    if (!window.confirm("¿Revertir este cruce? Los movimientos vuelven a pendientes y las partidas anteriores se restauran.")) return;
    setResultado(revertirCruceManual(resultado, id));
  }
  function deshacerCruceAutomatico(indice: number) {
    if (!resultado) return;
    if (!window.confirm("¿Revertir este cruce? Los movimientos quedan pendientes para cruzar o clasificar a mano.")) return;
    setResultado(revertirCruceAutomatico(resultado, indice));
  }

  function cargarAnterior(v:ResultadoConciliacion){
    if(!base||ocupada||bloqueado||!listo)return
    try{
      const copia=prepararRecuperacion(base,v)
      if(!confirm("¿Cargar la versión "+v.version+" de "+periodo+"? Se reemplazarán los cambios sin guardar y tu copia automática. Las versiones guardadas se conservarán."))return
      setSelLibro(new Set());setSelExtracto(new Set());setSelPartidas(new Set())
      setClaseTipo({});setClaseMotivo({});filtrar("");filtrarTipos({});setJustificacion("")
      setLibro(null);setExtracto(null);hash({libro:"",extracto:""});setAdvertenciasParseo([]);setAdvertenciasImportacion([])
      setMostrarVistaPrevia(false);setError(null);setResultado(copia);historial([])
    }catch(e){setError(String(e))}
  }

  async function guardar(destino?:"Cerrada"|"Devuelta") {
    if (edicion || !resultado || !perfil || !cuenta || borrando || conflicto || guardando || cargandoPeriodo || borrador) return;
    setGuardando(true);
    setError(null);
    try {
      if(resultado.periodo!==periodo||resultado.cuentaId!==cuenta.id)throw Error("Cambió la cuenta o el período")
      const etapa=destino||"Elaboración"
      if(destino&&perfil.rol!=="administrador")throw Error("Solo el administrador puede verificar o reabrir.")
      if(bloqueado!==(destino==="Devuelta"))throw Error("El período requiere autorización del administrador.")
      if(destino==="Cerrada"){
        if(resultado.estado!=="CONCILIADA"||resultado.saldoPendiente!==0||resultado.pendientesLibro.length+resultado.pendientesExtracto.length)
          throw Error("Para verificar se necesita diferencia cero y ningún movimiento pendiente. Puede guardar el avance.")
        if(!confirm("¿Guardar y verificar la conciliación de "+cuenta.enlace+" de "+periodo+"? Quedará bloqueada hasta que un administrador autorice la edición."))return
      }
      const nota=etapa==="Devuelta"?"Reabierta por "+perfil.nombre:resultado!==base&&resultado.nota?.startsWith("Recuperada desde la versión ")?resultado.nota:""
      const registro:ResultadoConciliacion={...(bloqueado?base!:resultado),ciclo:base?(base.ciclo??"inicial"):crypto.randomUUID(),etapa,nota,responsable:bloqueado?base?.responsable:perfil.nombre,
        ...(etapa==="Cerrada"?{verificado:true,verificadoPor:perfil.nombre,verificadoEn:new Date().toISOString()}:
         {verificado:false,verificadoPor:undefined,verificadoEn:undefined})}
      const trabajo=cola.current
      await trabajo.pendiente
      const origen=!bloqueado&&trabajo.revision&&listo?{uid:perfil.uid,revision:trabajo.revision}:undefined
      const nuevaVersion=await guardarNuevaVersionConciliacion(registro,base?.version??0,origen)
      if(trabajo!==cola.current)return
      trabajo.revision=null;recuperado.current=null
      const nuevo={...registro,version:nuevaVersion}
      setSinHistorico(false);guardarBase(nuevo);guardarResultado(nuevo);setBorrador(null);alertaVersion(false);avisar((destino==="Cerrada"?"Verificada y bloqueada":destino==="Devuelta"?"Conciliación reabierta":"Conciliación guardada")+" · "+new Date().toLocaleTimeString())
      historial([])
      const cruceManuales = resultado.crucesManuales ?? [];
      await registrarTrazabilidad({
        uid: perfil.uid,
        accion: destino==="Devuelta"?"reabrir_conciliacion":"guardar_conciliacion",
        cuentaId: cuenta.id,
        periodo,
        detalle: `${etapa}, versión ${nuevaVersion}, estado ${resultado.estado}, ${cruceManuales.length} cruces manuales` +
          (resultado.importada ? ", importada desde Excel" : "") +
          (resultado.ajusteAproximacion ? `, ajuste por aproximación ${resultado.ajusteAproximacion.valor}` : ""),
      }).catch(()=>avisar("Versión guardada. No se pudo registrar el evento."));
    } catch (e) {
      // Antes un fallo aquí era silencioso (el botón volvía a la normalidad sin avisar).
      if(destino==="Devuelta"&&String(e).includes("permission"))setError("Firebase rechazó la reapertura. Compruebe que las reglas de Firestore estén actualizadas y que su perfil de administrador esté activo.")
      else setError("No se pudo "+(destino==="Devuelta"?"reabrir":"guardar")+" la conciliación. "+(e instanceof Error?e.message:String(e)))
    } finally {
      setGuardando(false);
    }
  }

  async function borrarConciliacionActual() {
    if(edicion||!base||guardando||conflicto||bloqueado)return
    if (!cuenta || !perfil || perfil.rol !== "administrador") return;
    const confirmado = window.confirm(
      `¿Seguro que quieres archivar la conciliación de ${cuenta.banco} — ${periodo}? ` +
      `Se retirarán todas sus versiones activas y se descartará tu borrador actual. Podrás restaurar las versiones guardadas desde la papelera.`
    );
    if (!confirmado) return;

    setBorrando(true);
    try {
      const trabajo=cola.current
      await trabajo.pendiente
      await borrarConciliacion(cuenta.id,periodo,base,perfil.uid,listo?trabajo.revision:null)
      trabajo.revision=null
      guardarBase(null);guardarResultado(null);historial([]);limpiarSeleccion();alertaVersion(false);habilitar(true)
      avisar("En papelera. Ya puede iniciar una nueva conciliación o restaurar la anterior.")
      await registrarTrazabilidad({
        uid: perfil.uid,
        accion: "archivar_conciliacion",
        cuentaId: cuenta.id,
        periodo,
      }).catch(()=>avisar("Archivada. No se pudo registrar el evento."));
      setExtracto(null);
      setLibro(null);
      setSaldoExtractoManual("");
      setInteresesManual("");
    } catch(e){setError("No se pudo archivar. "+String(e))} finally {
      setBorrando(false);
    }
  }

  const desglose=resultado?indicadores(resultado):null
  const puedeRegularizar=perfil?.rol==="administrador"&&!bloqueado&&!edicion&&!conflicto&&!selPartidas.size&&!selExtracto.size&&!selLibro.size
  const ocupada=!!edicion||guardando||borrando||conflicto||cargandoPeriodo||leyendo>0||importando||!!borrador
  const seleccion=calcularCruceSeleccion()
  const incompletas=mostrarVistaPrevia&&resultado?resultado.partidasConciliatorias.map(p=>({p,...detalleImpresion(p,resultado)})).filter(d=>!d.fecha||!d.descripcion):[]
  const mostrarContador=!!seleccion&&(seleccion.cantidad>0||!!edicion)&&!bloqueado&&!borrador
  if (!cuenta) return <p className="cargando">{error||"Cargando cuenta…"}</p>;

  return (
    <div className={"pagina-cuenta"+(mostrarContador?" seleccion-activa":"")+(edicion?" editando-cruce":"")}>
      <h1>{cuenta.enlace}</h1>
      {conflicto&&<p className="banner-advertencia" role="alert">La conciliación activa cambió o fue retirada. Revise el historial antes de recargar.</p>}
      <div className="mando-cuenta no-imprimir">
      <div className="atajos-pasos" role="group" aria-label="Navegación y acciones">
        <button type="button" onClick={()=>desplegarPasos(true)}>Expandir todo</button>
        <button type="button" onClick={()=>desplegarPasos(false)}>Contraer todo</button>
        {resultado&&!edicion&&!borrador&&!cargandoPeriodo&&<div className="herramientas-cuenta" role="group" aria-label="Acciones de conciliación">
          {!bloqueado&&<button className="guardar-fijo" disabled={ocupada} onClick={()=>guardar()}>{guardando?"Guardando…":"Guardar conciliación"}</button>}
          {!bloqueado&&perfil?.rol==="administrador"?
            <button disabled={ocupada} className="verificar-cuenta" onClick={()=>guardar("Cerrada")}>
              Verificar y bloquear
            </button>:resultado.verificado&&<span>✓ Verificado por {resultado.verificadoPor}</span>}
          {(!firmantes||errorFirmas)&&<span role="status">{errorFirmas||"Cargando firmantes…"}</span>}
          <button disabled={!firmantes||!!errorFirmas} onClick={()=>setMostrarVistaPrevia(true)}>Vista previa / imprimir</button>
          <button disabled={!firmantes||!!errorFirmas} className="exportar-cuenta" onClick={()=>exportarConciliacionXlsx(cuenta,resultado,firmantes)}>Exportar XLSX</button>
          {!bloqueado&&<>
            {Math.abs(resultado.saldoPendiente) >= 0.005 && Math.abs(resultado.saldoPendiente) <= LIMITE_AJUSTE && (
              <button disabled={ocupada} onClick={ajustarDiferenciaMinima}>
                Ajustar diferencia de {fmtCOP(resultado.saldoPendiente)}
              </button>
            )}
            {resultado.ajusteAproximacion && (
              <button disabled={ocupada} onClick={quitarAjusteAproximacion}>
                Quitar ajuste por aproximación ({fmtCOP(resultado.ajusteAproximacion.valor)})
              </button>
            )}
            {perfil?.rol === "administrador" && (
              <button onClick={borrarConciliacionActual} disabled={ocupada||!base} className="boton-peligro">
                {borrando ? "Borrando…" : "Enviar a papelera"}
              </button>
            )}
          </>}
        </div>}
        {edicion&&<strong>Edición de cruce · confirme o cancele abajo</strong>}
      </div>
      <div className="barraControl no-imprimir">{periodo} · {bloqueado?"Verificada / bloqueada":"Editable"} · {desglose&&desglose.heredada!=null&&<>Heredada {fmtCOP(desglose.heredada)} · Mes proyectado {fmtCOP(desglose.mes!)} · </>}Diferencia actual {fmtCOP(resultado?.saldoPendiente??0)} · {conflicto?"Revise el historial antes de continuar.":mensaje}
      {resultado!==base&&resultado?.nota?.startsWith("Recuperada desde la versión ")?<strong>{resultado.nota}. Revisa y pulsa Guardar conciliación para crear una nueva versión.</strong>:base?.nota&&<p>{base.nota}</p>}
      {borrador&&!bloqueado&&<button onClick={()=>{setResultado(borrador);setBorrador(null);avisar('Borrador recuperado')}}>Recuperar borrador</button>}
      {borrador&&!bloqueado&&<button onClick={()=>{if(confirm("¿Continuar con la versión guardada? El próximo cambio reemplazará su borrador."))setBorrador(null)}}>Continuar sin recuperar</button>}
      {resultado&&!edicion&&!borrador&&!cargandoPeriodo&&<>
      {bloqueado&&<strong>Edición bloqueada</strong>}
      {perfil?.rol==="administrador"&&bloqueado&&<button disabled={ocupada} onClick={()=>guardar("Devuelta")}>Reabrir</button>}
      <button onClick={async()=>{
        if(hist.length)return historial([])
        const trabajo=cola.current
        try{
          const lista=await versiones(cuenta.id,periodo)
          if(trabajo!==cola.current)return
          historial(lista)
          if(!lista.length)avisar("Este período todavía no tiene versiones guardadas.")
        }catch(e){setError("No se pudo consultar el historial. "+String(e))}
      }}>Comparar versiones</button>
      </>}</div>
      {error&&<p role="alert" className="error">{error}</p>}
      </div>
      {hist.length>0&&<div className="no-imprimir" style={{overflowX:"auto"}}>
      {bloqueado&&<p>Para cargar una versión, un administrador debe pulsar Reabrir y volver a Comparar versiones.</p>}
      {hist.length===1&&<p>Solo hay una versión guardada en este historial.</p>}
      <table><thead><tr><th>Versión</th><th>Responsable</th><th>Etapa</th><th>Banco</th><th>Libro</th><th>Diferencia</th><th>Observación</th><th>Recuperación</th></tr></thead><tbody>{hist.map((v,i)=><tr key={i}><td>{v.version}</td><td>{v.responsable||v.creadoPor}</td><td>{v.etapa}</td><td>{fmtCOP(v.saldoExtracto)}</td><td>{fmtCOP(v.saldoLibro)}</td><td>{fmtCOP(v.saldoPendiente)}</td><td>{v.nota}</td><td>{base&&v.version<base.version?<button disabled={ocupada||bloqueado||!listo} onClick={()=>cargarAnterior(v)}>Cargar esta versión</button>:v.version===base?.version?"Actual":"Recargar período"}</td></tr>)}</tbody></table></div>}
      <p className="subtitulo">
        {cuenta.banco} · {cuenta.sinExtracto ? "sin extracto bancario digital (solo libro)" : `formato de extracto: ${cuenta.formatoExtracto}`} ·{" "}
        <Link to={`/cuentas/${cuenta.id}/historico`}>Ver histórico</Link>
        {perfil?.rol === "administrador" && (
          <>
            {" · "}
            <button className="boton-enlace" disabled={!!edicion} onClick={toggleSinExtracto}>
              {cuenta.sinExtracto ? "Esta cuenta sí tiene extracto (quitar modo manual)" : "Esta cuenta no tiene extracto bancario"}
            </button>
          </>
        )}
      </p>

      {sinHistorico&&!base&&requiereCarga(cuenta,false,ultimoMesVencido())&&(!cuenta.periodoInicio||periodo>=cuenta.periodoInicio) && (
        <div className="banner-advertencia">
          Esta cuenta no tiene saldo inicial migrado del Seguimiento 2026. La primera conciliación
          que guardes aquí no tendrá partidas anteriores de arrastre — verifica el saldo de apertura
          con el contador antes de considerarla definitiva.
        </div>
      )}

      <div className="selector-periodo">
        <label>
          Año
          <input type="number" disabled={!!edicion||guardando||borrando||importando||leyendo>0} value={anio} onChange={(e) => setAnio(+e.target.value)} />
        </label>
        <label>
          Mes
          <select disabled={!!edicion||guardando||borrando||importando||leyendo>0} value={mes} onChange={(e) => setMes(+e.target.value)}>
            {MESES.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </select>
        </label>
      </div>


      {mostrarContador&&seleccion?.restante&&<dialog ref={dialogoSaldo} className="dialogo-saldo no-imprimir" aria-labelledby="titulo-saldo">
        <h2 id="titulo-saldo">Confirmar cruce con saldo</h2>
        <p>{seleccion.cantidad} seleccionados · Banco {fmtCOP(seleccion.banco)} · Libro {fmtCOP(seleccion.libro)}</p>
        <p>Quedará una partida de <strong>{fmtCOP(seleccion.restante.valor)}</strong> en la conciliación.</p>
        {seleccion.alternativa&&<p className="banner-advertencia">Los signos son opuestos. La diferencia suma ambos importes absolutos. Revisa los movimientos y elige el origen del saldo.</p>}
        <div className="edita-partida">
          <button onClick={()=>dialogoSaldo.current?.close()}>Volver a la selección</button>
          <button disabled={guardando||conflicto} onClick={()=>confirmarCruceManual("banco")}>
            {seleccion.alternativa?"Registrar en banco":"Confirmar cruce"} · {seleccion.restante.tipo}
          </button>
          {seleccion.alternativa&&<button disabled={guardando||conflicto} onClick={()=>confirmarCruceManual("libro")}>Registrar en libro · {seleccion.alternativa.tipo}</button>}
        </div>
      </dialog>}
      {mostrarContador&&seleccion&&<ContadorCruce justificacion={justificacion} escribir={setJustificacion} c={seleccion} editando={!!edicion}
        ocupado={guardando||borrando||conflicto} confirmar={()=>confirmarCruceManual()} cancelar={limpiarSeleccion}
        quitar={(origen,id)=>origen==="extracto"?toggleSelExtracto(id):origen==="libro"?toggleSelLibro(id):toggleSelPartida(id)}/>}
      {!edicion&&!cargandoPeriodo&&<Continuidad key={clave+"-"+(previo?.version??0)} r={resultado} prev={previo} periodo={periodo} numero={cuenta.numeroCuenta} libro={libro?.saldoAnterior} banco={extracto?.saldoAnterior}/>}
      <fieldset ref={pasos} key={clave} disabled={bloqueado||guardando||borrando||cargandoPeriodo||!!borrador||leyendo>0||importando}>
      <Paso titulo="Archivos del período" detalle={periodo} abierto={!resultado}><div className="dropzone">
        <label>
          Importar conciliación ya hecha en Excel (una hoja, formato del Seguimiento) —{" "}
          {MESES[mes - 1]} {anio}
          <input
            type="file"
            accept=".xlsx,.xls"
            disabled={importando}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onArchivoImportacion(f);
              e.target.value = "";
            }}
          />
        </label>
        {importando && <p className="ayuda">Importando…</p>}
        {advertenciasImportacion.length > 0 && (
          <div className="banner-advertencia">
            {advertenciasImportacion.map((a, i) => <p key={i}>{a}</p>)}
          </div>
        )}
      </div>

      <div className="zona-carga">
        {cuenta.sinExtracto ? (
          <div className="dropzone">
            <p className="ayuda" style={{ marginTop: 0 }}>
              Esta cuenta no tiene extracto bancario digital — digita el saldo según el banco y
              los intereses del período (0 si no aplica). El sistema conciliará el libro SIGAM
              contra estos valores y las partidas anteriores.
            </p>
            <label>
              Saldo según banco al cierre del período
              <input type="text" placeholder="Ej: 1.234.567" value={saldoExtractoManual} onChange={(e) => setSaldoExtractoManual(e.target.value)} />
            </label>
            <label>
              Intereses del período
              <input type="text" placeholder="Ej: 0" value={interesesManual} onChange={(e) => setInteresesManual(e.target.value)} />
            </label>
          </div>
        ) : (
          <label className="dropzone">
            Extracto bancario ({cuenta.formatoExtracto})
            <input
              type="file"
              accept={cuenta.formatoExtracto === "docx" ? ".xls,.xlsx,.docx" : cuenta.formatoExtracto === "txt" ? ".txt" : ".xlsx,.xls"}
              onChange={(e) => e.target.files?.[0] && onArchivoExtracto(e.target.files[0])}
            />
          </label>
        )}
        <label className="dropzone">
          Libro contable (Excel SIGAM)
          <input type="file" accept=".xlsx,.xls" onChange={(e) => e.target.files?.[0] && onArchivoLibro(e.target.files[0])} />
        </label>
      </div>

      </Paso>
      {advertenciasParseo.map((a, i) => (
        <p key={i} className="advertencia-linea">⚠ {a}</p>
      ))}


      {!bloqueado&&(!resultado||libro)&&<>
        <button className="crear-anterior" type="button" onClick={()=>dialogoPartida.current?.showModal()}>
          + Crear partida anterior{nuevasAnteriores.length>0?" ("+nuevasAnteriores.length+(nuevasAnteriores.length===1?" añadida)":" añadidas)"):""}
        </button>
        <dialog className="dialogo-saldo nueva-anterior" ref={dialogoPartida} aria-labelledby="titulo-anterior">
          <h2 id="titulo-anterior">Crear partida anterior</h2>
          <p>El sistema carga las partidas del mes anterior automáticamente. Agrega aquí solo las que falten antes de ejecutar la conciliación.</p>
          <div className="clasificar-partida">
          <select
            aria-label="Tipo de partida anterior" value={nuevaPartidaTipo}
            onChange={(e) => setNuevaPartidaTipo(e.target.value as PartidaAnterior["tipo"])}
          >
            <option value="">Tipo…</option>
            {OPCIONES_TIPO_ANTERIOR.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <input type="date" title="Fecha original de la partida" aria-label="Fecha original de la partida" value={fechaManual} onChange={e=>fechaPartida(e.target.value)}/>
          <input
            type="text"
            aria-label="Descripción de la partida" placeholder="Descripción obligatoria"
            value={nuevaPartidaDescripcion}
            onChange={(e) => setNuevaPartidaDescripcion(e.target.value)}
          />
          <input
            type="text"
            aria-label="Valor de la partida" placeholder="Valor (ej: 500.000)"
            value={nuevaPartidaValor}
            onChange={(e) => setNuevaPartidaValor(e.target.value)}
          />
          <button disabled={!nuevaPartidaTipo || !nuevaPartidaValor || !fechaManual || !nuevaPartidaDescripcion.trim()} onClick={agregarPartidaAnteriorManual}>
            Agregar partida
          </button>
        </div>
        {nuevasAnteriores.map(p=><p className="edita-partida" key={p.id}>
          {p.tipo} · {fmtFechaCorta(p.fecha,periodo)} · {p.descripcion} · {fmtCOP(p.valorAbsoluto)}
          <button type="button" onClick={()=>quitarPartidaAnteriorManual(p.id)}>Quitar</button>
        </p>)}
        <button type="button" onClick={()=>dialogoPartida.current?.close()}>Cerrar</button>
        </dialog>
      </>}

      {libro && (cuenta.sinExtracto ? true : !!extracto) && (
        <Paso titulo="Vista previa y ejecución" abierto>
          <table>
            <tbody>
              {cuenta.sinExtracto ? (
                <tr><td>Saldo según banco (digitado)</td><td>{fmtCOP(parseMonto(saldoExtractoManual || "0"))}</td></tr>
              ) : (
                <>
                  <tr><td>Movimientos extracto</td><td>{extracto!.movimientos.length}</td></tr>
                  <tr><td>Saldo anterior / actual (extracto)</td><td>{fmtCOP(extracto!.saldoAnterior)} / {fmtCOP(extracto!.saldoActual)}</td></tr>
                </>
              )}
              <tr><td>Movimientos libro</td><td>{libro.movimientos.length}</td></tr>
              <tr><td>Saldo anterior / final (libro)</td><td>{fmtCOP(libro.saldoAnterior)} / {fmtCOP(libro.saldoFinal)}</td></tr>
            </tbody>
          </table>
          <p><label><input type="checkbox" checked={soloIndividuales} onChange={e=>soloExactos(e.target.checked)}/> Cruzar automáticamente solo uno a uno al centavo. Dejar las sumas para revisión manual.</label></p>
          <button onClick={ejecutarConciliacion} disabled={cuenta.sinExtracto && saldoExtractoManual.trim() === ""}>
            Ejecutar conciliación
          </button>
        </Paso>
      )}

      {resultado && (
        <div className="resultado-conciliacion no-imprimir">
          <Paso titulo="Resultado" detalle={"Versión "+resultado.version+" · "+resultado.estado.replace(/_/g," ")+" · "+fmtCOP(resultado.saldoPendiente)} abierto>
          <input placeholder="Filtrar pendientes por fecha, texto o valor" value={filtro} onChange={e=>filtrar(e.target.value)}/>
          <button onClick={()=>{setSelExtracto(new Set([...selExtracto,...bancoFiltrado.visibles.map(x=>x.id)]));setSelLibro(new Set([...selLibro,...libroFiltrado.visibles.map(x=>x.id)]))}}>Marcar visibles de banco y libro</button>
          {resultado.importada && (
            <p className="banner-advertencia">
              📥 Conciliación importada desde Excel (resumen por categoría, sin detalle de movimientos).
              Revísala y presiona "Guardar conciliación" para registrarla como versión nueva.
            </p>
          )}
          {resultado.migrada && (
            <p className="banner-advertencia">
              📋 Esta conciliación viene migrada del Seguimiento 2026 (solo el resumen por categoría,
              sin el detalle de cada movimiento). Si subes el extracto y el libro de este mes y le das
              "Ejecutar conciliación", se reemplaza por una versión nueva con todo el detalle.
            </p>
          )}
          <p className={`estado-grande estado-${resultado.estado.toLowerCase()}`}>{resultado.estado}</p>

          <table className="tabla-resumen">
            <tbody>
              <tr><td>Saldo según libro</td><td>{fmtCOP(resultado.saldoLibro)}</td></tr>
              <tr><td>Saldo según extracto</td><td>{fmtCOP(resultado.saldoExtracto)}</td></tr>
              <tr><td>Rendimientos pendientes acumulados</td><td>{fmtCOP(resultado.intereses)}</td></tr>
              <tr><td>Movimientos cruzados</td><td>{resultado.cruzados.length} ({resultado.cruzados.filter(c=>c.manual).length} manuales)</td></tr>
              <tr><td>Pendientes banco</td><td>{resultado.pendientesExtracto.length}</td></tr>
              <tr><td>Pendientes libro</td><td>{resultado.pendientesLibro.length}</td></tr>
              {resultado.ajusteAproximacion && (
                <tr><td>Ajuste por aproximación</td><td>{fmtCOP(resultado.ajusteAproximacion.valor)}</td></tr>
              )}
              <tr><td><strong>Saldo pendiente</strong></td><td><strong>{fmtCOP(resultado.saldoPendiente)}</strong></td></tr>
            </tbody>
          </table>

          {!resultado.importada&&!resultado.migrada&&<ControlCierre r={resultado}
            seleccion={!!(selExtracto.size||selLibro.size||selPartidas.size||Object.values(claseMotivo).some(x=>x.trim())||[...resultado.pendientesLibro,...resultado.pendientesExtracto].some(m=>claseTipo[m.id]&&claseTipo[m.id]!==tipoNatural(m)))}
            clasificar={()=>{
              if(bloqueado||!confirm("¿Clasificar todos los movimientos pendientes según su origen y signo? Diferencia prevista "+fmtCOP(proyeccion(resultado))+". Las partidas anteriores se conservan."))return
              setResultado(clasificarPorNaturaleza(resultado));setClaseTipo({});setClaseMotivo({});filtrar("")
            }}/>}
          </Paso>
          {(resultado.cruzados.length > 0 || (resultado.partidasCruzadas ?? []).length > 0 || (resultado.crucesManuales ?? []).length > 0) && (
            <Paso titulo="Informe de cruces" detalle={resultado.cruzados.length+(resultado.crucesManuales?.length??0)+(resultado.partidasCruzadas?.length??0)}><div className="informe-cruce">

              {resultado.cruzados.length > 0 && (
                <>
                  <p className="ayuda">Movimientos del banco cruzados contra el libro. El filtro usa el tipo natural de cada movimiento.</p>{automaticos.control}
                  <table>
                    <thead><tr><th>Banco</th><th>Libro</th><th>Origen</th><th></th></tr></thead>
                    <tbody>
                      {automaticos.visibles.map(({c,i}) => {
                        // Datos guardados directamente en el momento del cruce (siempre
                        // correctos). Si la conciliación se guardó antes de este cambio
                        // y no los tiene, se busca por id en lo que haya cargado ahora
                        // (puede fallar si el navegador ya no tiene esos archivos).
                        const bancoTexto = c.extractoTexto
                          ? c.extractoTexto
                          : c.extractoDescripcion
                          ? `${c.extractoFecha ?? ""} — ${c.extractoDescripcion} — ${fmtCOP(c.extractoValor ?? 0)}`
                          : (() => {
                              const em = extracto?.movimientos.find((m) => m.id === c.extractoId);
                              return em ? `${em.fecha} — ${em.descripcion} — ${fmtCOP(em.valor)}` : c.extractoId;
                            })();
                        const libroTexto = c.libroDescripcion ?? (() => {
                          const lms = c.libroIds
                            .map((id) => libro?.movimientos.find((m) => m.id === id))
                            .filter((m): m is Movimiento => !!m);
                          return lms.length > 0 ? lms.map((m) => `${m.fecha} — ${m.descripcion} — ${fmtCOP(m.valor)}`).join(" + ") : c.libroIds.join(", ");
                        })();
                        return (
                          <tr key={i}>
                            <td>{bancoTexto}<details><summary>¿Por qué se cruzó?</summary>{c.motivo||"Cruce agrupado o histórico sin detalle de criterios"}</details></td>
                            <td>{libroTexto}</td>
                            <td>{c.manual ? `Manual (${c.usuario})` : "Automático"}</td>
                            <td>
                              {c.extractoMovs && c.libroMovs && (
                                <button onClick={() => deshacerCruceAutomatico(i)}>Revertir</button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </>
              )}

              {(resultado.partidasCruzadas ?? []).length > 0 && (
                <>
                  <p className="ayuda">Partidas anteriores que cruzaron con un movimiento de este mes:</p>{cruzadas.control}
                  <table>
                    <thead><tr><th>Partida anterior</th><th>Cruzó con</th><th>Valor</th></tr></thead>
                    <tbody>
                      {cruzadas.visibles.map((pc, i) => (
                        <tr key={i}>
                          <td>{pc.partidaDescripcion}</td>
                          <td>{pc.origen === "extracto" ? "Banco" : "Libro"}: {pc.movimientoDescripcion}</td>
                          <td>{fmtCOP(pc.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {(resultado.crucesManuales ?? []).length > 0 && (
                <>
                  <p className="ayuda">Cruces manuales (banco / libro / partidas anteriores, mezclados a mano). Cada cruce aparece en los tipos que contiene.</p>{manuales.control}
                  <table>
                    <thead><tr><th>Elementos cruzados</th><th>Usuario</th><th>Justificación</th><th></th></tr></thead>
                    <tbody>
                      {manuales.visibles.map((cm) => (
                        <tr key={cm.id}>
                          <td>{cm.elementos.map((e) => `${e.texto} — ${fmtCOP(e.valor)}`).join("; ")}</td>
                          <td>{cm.usuario}<br /><small>{new Date(cm.fecha).toLocaleString("es-CO")}</small></td>
                          <td>{cm.justificacion ?? "—"}</td>
                          <td>
                            {cm.snapshot
                              ? <><button onClick={()=>editarCruceManual(cm.id)}>Editar cruce</button> <button onClick={() => deshacerCruceManual(cm.id)}>Deshacer cruce</button></>
                              : <small>No reversible (guardado antes de esta función)</small>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </>
              )}

              {hayPorClasificar && (
                <p className="ayuda">
                  Quedaron {pendientesExtractoManual.length + pendientesLibroManual.length} movimiento(s) y{" "}
                  {partidasDisponibles.length} partida(s) anterior(es) sin cruzar — más abajo, en
                  "Conciliación manual", los puedes seleccionar y cruzar a mano (entre ellos o con partidas
                  anteriores), o clasificar los movimientos como partida.
                </p>
              )}
            </div></Paso>
          )}

          {sugerencias.length > 0 && (
            <Paso titulo="Cruces sugeridos con partidas anteriores" detalle={sugerencias.length}><div className="pendientes">
              <p className="ayuda">
                Después de cruzar los movimientos del mes, el sistema encontró posibles cruces con
                partidas anteriores. Confirma los que sean correctos (la partida anterior deja de
                contar en el saldo pendiente). Si dices que no, esos movimientos pasan a
                "Conciliación manual" para clasificarlos. Un cruce confirmado se puede revertir.
              </p>
              {sugeridas.control}
              {sugeridas.visibles.map((sg) => {
                const partidasSg = resultado.partidasConciliatorias.filter((p) => sg.partidaIds.includes(p.id));
                return (
                  <div key={sg.id} className="informe-cruce">
                    <table>
                      <thead><tr><th>Partida anterior</th><th>Fecha</th><th>Descripción</th><th>Valor</th></tr></thead>
                      <tbody>
                        {partidasSg.map((p) => (
                          <tr key={p.id}>
                            <td>{p.tipo}</td><td>{fmtFechaCorta(p.fecha, periodo) || "—"}</td><td>{p.descripcion}</td><td>{fmtCOP(p.valorAbsoluto)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <table>
                      <thead><tr><th>{sg.origen === "extracto" ? "Movimiento del banco" : "Movimiento del libro"}</th><th>Fecha</th><th>Descripción</th><th>Valor</th></tr></thead>
                      <tbody>
                        {sg.movimientos.map((m) => (
                          <tr key={m.id}>
                            <td>{sg.origen === "extracto" ? "Banco" : "Libro"}</td><td>{fmtFechaCorta(m.fecha, periodo)}</td><td>{m.descripcion}</td><td>{fmtCOP(m.valor)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="acciones-resultado">
                      <button onClick={() => aceptarSugerencia(sg.id)}>Confirmar cruce</button>
                      <button onClick={() => descartarSugerencia(sg.id)}>No, clasificar a mano</button>
                    </div>
                  </div>
                );
              })}
              {sugeridas.visibles.length > 1 && (
                <button onClick={aceptarSugerenciasVisibles}>Confirmar visibles ({sugeridas.visibles.length})</button>
              )}
            </div></Paso>
          )}

          {hayPorClasificar && (
            <div className="pendientes zona-manual">
              <div className="ayuda-cruce">
                <button type="button" onClick={()=>ayudaManual.current?.showModal()}>Instrucciones de cruce</button>
                <button type="button" onClick={()=>exportarPartidasNoCruzadasXlsx(cuenta,resultado,partidasDisponibles)}>Descargar partidas no cruzadas (.xlsx)</button>
              </div>
              <dialog ref={ayudaManual} className="dialogo-saldo" aria-labelledby="titulo-ayuda">
                <h2 id="titulo-ayuda">Conciliación manual</h2>
                <ol>
                  <li>Marca dos o más movimientos o partidas anteriores. La selección se conserva al filtrar.</li>
                  <li>Revisa el total y la diferencia en la barra inferior. Puedes escribir una justificación.</li>
                  <li>Confirma el cruce. Si hay una diferencia, revisa el saldo que se registrará como partida.</li>
                </ol>
                <p>Para registrar un movimiento sin cruzarlo con otro, elige su tipo en la tabla y pulsa «Clasificar».</p>
                <button onClick={()=>ayudaManual.current?.close()}>Entendido</button>
              </dialog>
              <Paso titulo="Movimientos pendientes del banco" detalle={pendientesExtractoManual.length+" · "+selExtracto.size+" seleccionados"}>
                {bancoFiltrado.control}
              <table>
                <thead><tr><th></th><th>Fecha</th><th>Descripción</th><th>Valor</th><th>Clasificar como partida</th></tr></thead>
                <tbody>
                  {bancoFiltrado.visibles.map((m: Movimiento) => (
                    <tr key={m.id} className={selExtracto.has(m.id) ? "fila-seleccionada" : ""}>
                      <td>
                        <input type="checkbox" checked={selExtracto.has(m.id)} onChange={() => toggleSelExtracto(m.id)} />
                      </td>
                      <td>{m.fecha}</td><td>{m.descripcion}</td><td>{fmtCOP(m.valor)}</td>
                      <td>
                        <div className="clasificar-partida">
                          <select
                            value={claseTipo[m.id] ?? tipoNatural(m)}
                            onChange={(e) => setClaseTipo((p) => ({ ...p, [m.id]: e.target.value as PartidaAnterior["tipo"] }))}
                          >
                            <option value="">Tipo…</option>
                            {OPCIONES_TIPO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <input
                            type="text"
                            placeholder="Motivo"
                            value={claseMotivo[m.id] ?? ""}
                            onChange={(e) => setClaseMotivo((p) => ({ ...p, [m.id]: e.target.value }))}
                          />
                          <button disabled={!(claseTipo[m.id]??tipoNatural(m))} onClick={() => clasificarComoPartida(m, "extracto")}>
                            Clasificar
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              </Paso>
              <Paso titulo="Movimientos pendientes del libro" detalle={pendientesLibroManual.length+" · "+selLibro.size+" seleccionados"}>
                {libroFiltrado.control}
              <table>
                <thead><tr><th></th><th>Fecha</th><th>Descripción</th><th>Valor</th><th>Clasificar como partida</th></tr></thead>
                <tbody>
                  {libroFiltrado.visibles.map((m: Movimiento) => (
                    <tr key={m.id} className={selLibro.has(m.id) ? "fila-seleccionada" : ""}>
                      <td>
                        <input type="checkbox" checked={selLibro.has(m.id)} onChange={() => toggleSelLibro(m.id)} />
                      </td>
                      <td>{m.fecha}</td><td>{m.descripcion}</td><td>{fmtCOP(m.valor)}</td>
                      <td>
                        <div className="clasificar-partida">
                          <select
                            value={claseTipo[m.id] ?? tipoNatural(m)}
                            onChange={(e) => setClaseTipo((p) => ({ ...p, [m.id]: e.target.value as PartidaAnterior["tipo"] }))}
                          >
                            <option value="">Tipo…</option>
                            {OPCIONES_TIPO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          </select>
                          <input
                            type="text"
                            placeholder="Motivo"
                            value={claseMotivo[m.id] ?? ""}
                            onChange={(e) => setClaseMotivo((p) => ({ ...p, [m.id]: e.target.value }))}
                          />
                          <button disabled={!(claseTipo[m.id]??tipoNatural(m))} onClick={() => clasificarComoPartida(m, "libro")}>
                            Clasificar
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              </Paso>
              {partidasDisponibles.length > 0 && (
                <Paso titulo="Partidas anteriores sin cruzar" detalle={partidasDisponibles.length+" · "+selPartidas.size+" seleccionadas"}>
                  {puedeRegularizar&&<p className="ayuda">Regularizar permite corregir el valor, cambiar el tipo o retirar una partida del período actual. Debe indicar el soporte y guardar la conciliación. El cierre anterior se conserva.</p>}
                  {sinCruzar.control}
                  <table>
                    <thead><tr><th></th><th>Tipo</th><th>Descripción</th><th>Valor</th>{puedeRegularizar&&<th>Regularización</th>}</tr></thead>
                    <tbody>
                      {sinCruzar.visibles.map((p) => (
                        <tr key={p.id} className={selPartidas.has(p.id) ? "fila-seleccionada" : ""}>
                          <td>
                            <input type="checkbox" checked={selPartidas.has(p.id)} onChange={() => toggleSelPartida(p.id)} />
                          </td>
                          <td>{p.tipo}</td><td>{p.descripcion}</td><td>{fmtCOP(p.valorAbsoluto)}</td>
                          {puedeRegularizar&&<td>{p.id.startsWith("prev-")&&<Regularizar key={p.id+"-"+resultado.regularizaciones?.length} r={resultado} p={p} perfil={perfil!} aplicar={setResultado}/>}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </Paso>
              )}


            </div>
          )}

          {resultado.partidasConciliatorias.length > 0 && (
            <Paso titulo="Partidas conciliatorias registradas" detalle={resultado.partidasConciliatorias.length}>
              {registradas.control}
              <table>
                <thead><tr><th>Tipo</th><th>Fecha</th><th>Descripción</th><th>Valor</th><th>Clasificación</th></tr></thead>
                <tbody>
                  {registradas.visibles.map((p) => (
                    <tr key={p.id}><td>{p.tipo}</td><td>{fmtFechaCorta(p.fecha, periodo) || "—"}</td><td>{p.descripcion}</td><td>{fmtCOP(p.valorAbsoluto)}</td>
                    <td>{!bloqueado&&<EditorPartida partida={p}
                      cambiar={(tipo,motivo)=>setResultado(cambiarClasificacion(resultado,p.id,tipo,motivo))}
                      quitar={()=>{setResultado(revertirClasificacion(resultado,p.id));filtrar("");avisar("Clasificación quitada. Movimiento devuelto a pendientes.")}}/>}</td></tr>
                  ))}
                </tbody>
              </table>
            </Paso>
          )}

          <Paso titulo="Firmantes del formato impreso">
            {firmantes?.map((f,i)=><p key={i}><strong>{f.nombre||"Firma manual"}</strong> · {f.rol}</p>)}
            <Link to="/configuracion">Editar firmantes en Configuración</Link>
          </Paso>

        </div>
      )}

      </fieldset>{mostrarVistaPrevia && resultado && cuenta && firmantes && !errorFirmas && (
        <div className="overlay-modal" onClick={() => setMostrarVistaPrevia(false)}>
          <div className="modal-vista-previa" onClick={(e) => e.stopPropagation()}>
            <div className="modal-cabecera">
              <h3>Vista previa de la conciliación</h3>
              <button className="modal-cerrar" onClick={() => setMostrarVistaPrevia(false)}>✕</button>
            </div>
            <div className="modal-cuerpo">
              {sugerencias.length > 0 && (
                <div className="aviso-vp">
                  Hay {sugerencias.length} cruce(s) sugerido(s) con partidas anteriores sin confirmar; resuélvelos en la pantalla principal.
                </div>
              )}
              {(pendientesExtractoManual.length > 0 || pendientesLibroManual.length > 0) && (
                <div className="aviso-vp">
                  El sistema no logró cruzar {pendientesExtractoManual.length + pendientesLibroManual.length}{" "}
                  movimiento(s) automáticamente. Puedes clasificarlos aquí mismo como partida conciliatoria
                  para que la conciliación quede cuadrada antes de imprimir — elige el tipo y escribe el motivo.
                </div>
              )}

              {incompletas.length>0&&<details className="aviso-vp no-imprimir">
                <summary>{incompletas.length} partida(s) con datos por completar. Si falta la fecha original se imprime el corte del período.</summary>
                {incompletas.map(({p,fecha,descripcion})=><form key={p.id} className="edita-partida" onSubmit={e=>{
                  e.preventDefault()
                  if(bloqueado||guardando||edicion||borrador)return
                  const datos=new FormData(e.currentTarget)
                  const fecha=String(datos.get("fecha")||""),descripcion=String(datos.get("descripcion")||"").trim()
                  if(!fecha||!descripcion)return
                  setResultado({...resultado,partidasConciliatorias:resultado.partidasConciliatorias.map(x=>x.id===p.id?{...x,fecha,descripcion}:x)})
                }}>
                  <span>{p.tipo} · {fmtCOP(p.valorAbsoluto)}</span>
                  <input type="date" aria-label="Fecha original" name="fecha" required defaultValue={fecha} readOnly={!!fecha||bloqueado}/>
                  <input aria-label="Descripción" name="descripcion" placeholder="Descripción" required defaultValue={descripcion} readOnly={bloqueado} style={{flex:1}}/>
                  {!bloqueado&&<button disabled={guardando||!!edicion||!!borrador}>Aplicar a la conciliación</button>}
                </form>)}
                {!bloqueado&&<p>Al terminar, cierra la vista previa y guarda la conciliación para conservar los datos.</p>}
              </details>}
              <div className="vista-previa-hoja">
                <FormatoImpresion cuenta={cuenta} resultado={resultado} firmantes={firmantes} />
              </div>

              {(pendientesExtractoManual.length > 0 || pendientesLibroManual.length > 0) && (
                <div className="pendientes" style={{ marginTop: "1.5rem" }}>
                  {pendientesExtractoManual.length > 0 && (
                    <>
                      <h4>Sin cruzar — banco</h4>{bancoFiltrado.control}
                      <table>
                        <thead><tr><th>Fecha</th><th>Descripción</th><th>Valor</th><th>Clasificar</th></tr></thead>
                        <tbody>
                          {bancoFiltrado.visibles.map((m) => (
                            <tr key={m.id}>
                              <td>{m.fecha}</td><td>{m.descripcion}</td><td>{fmtCOP(m.valor)}</td>
                              <td>
                                <div className="clasificar-partida">
                                  <select value={claseTipo[m.id] ?? tipoNatural(m)} onChange={(e) => setClaseTipo((p) => ({ ...p, [m.id]: e.target.value as PartidaAnterior["tipo"] }))}>
                                    <option value="">Tipo…</option>
                                    {OPCIONES_TIPO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                  </select>
                                  <input type="text" placeholder="Motivo" value={claseMotivo[m.id] ?? ""} onChange={(e) => setClaseMotivo((p) => ({ ...p, [m.id]: e.target.value }))} />
                                  <button disabled={!(claseTipo[m.id]??tipoNatural(m))} onClick={() => clasificarComoPartida(m, "extracto")}>Aplicar</button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                  {pendientesLibroManual.length > 0 && (
                    <>
                      <h4>Sin cruzar — libro</h4>{libroFiltrado.control}
                      <table>
                        <thead><tr><th>Fecha</th><th>Descripción</th><th>Valor</th><th>Clasificar</th></tr></thead>
                        <tbody>
                          {libroFiltrado.visibles.map((m) => (
                            <tr key={m.id}>
                              <td>{m.fecha}</td><td>{m.descripcion}</td><td>{fmtCOP(m.valor)}</td>
                              <td>
                                <div className="clasificar-partida">
                                  <select value={claseTipo[m.id] ?? tipoNatural(m)} onChange={(e) => setClaseTipo((p) => ({ ...p, [m.id]: e.target.value as PartidaAnterior["tipo"] }))}>
                                    <option value="">Tipo…</option>
                                    {OPCIONES_TIPO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                                  </select>
                                  <input type="text" placeholder="Motivo" value={claseMotivo[m.id] ?? ""} onChange={(e) => setClaseMotivo((p) => ({ ...p, [m.id]: e.target.value }))} />
                                  <button disabled={!(claseTipo[m.id]??tipoNatural(m))} onClick={() => clasificarComoPartida(m, "libro")}>Aplicar</button>
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )}
                </div>
              )}
            </div>
            <div className="modal-pie">
              <button onClick={()=>guardar()} disabled={guardando||bloqueado||conflicto}>{guardando ? "Guardando…" : "Guardar cambios"}</button>
              <button className="boton-primario" onClick={() => window.print()}>Imprimir / guardar PDF</button>
              <button onClick={() => setMostrarVistaPrevia(false)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

