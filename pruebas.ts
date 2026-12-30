import test from "node:test"
import assert from "node:assert/strict"
import {reconciliar,revertirCruceAutomatico} from "./src/engine/reconciliar"
import {validar,fechaOrigen} from "./src/engine/control"
import {derivarPartidasAnteriores} from "./src/engine/partidasAnteriores"
const mov=(id,valor=500,descripcion="Pago 23456",fecha="2026-03-01")=>({id,valor,descripcion,fecha,matched:false,origen:"libro"})
const rec=(lib,ext=[mov("e")])=>reconciliar({cuentaId:"1",periodo:"2026-03",movimientosExtracto:ext,movimientosLibro:lib,saldoLibro:500,saldoExtracto:500,intereses:0,partidasAnteriores:[],creadoPor:"prueba",version:1})
test("Referencia coincidente en ambos órdenes",()=>{
const l=[mov("b",500,"Otra 33333"),mov("a")]
for(const lista of [l,[...l].reverse()])assert.equal(rec(lista).cruzados[0].libroIds[0],"a")
})
test("Empate no se consume por sumas",()=>assert.equal(rec([mov("a"),mov("b"),mov("c",250),mov("d",250)]).cruzados.length,0))
test("Dos extractos iguales quedan para revisión",()=>assert.equal(rec([mov("a")],[mov("e"),mov("f")]).pendientesExtracto.length,2))
test("No cruza signos opuestos",()=>assert.equal(rec([mov("l",-500)]).cruzados.length,0))
test("Agrupa y revierte sin perder movimientos",()=>{const r=rec([mov("a",200),mov("b",300)]);assert.equal(r.cruzados.length,1);assert.equal(revertirCruceAutomatico(r,0).pendientesLibro.length,2)})
test("Fecha de arrastre",()=>{assert.equal(fechaOrigen("7","2026-03"),"2026-03-07");assert.equal(derivarPartidasAnteriores(rec([]))[0].fecha,"2026-03-01")})
const c={numeroCuenta:"123",banco:"Bancolombia"},l={movimientos:[mov("l")],saldoAnterior:0,saldoFinal:500},e={...l,periodo:"Marzo 2026",cuenta:"123",banco:c.banco,saldoActual:500}
test("Período en texto",()=>assert.deepEqual(validar(c,"2026-03",l,e,null),[]))
test("Rechaza otro mes",()=>assert.throws(()=>validar(c,"2026-02",l,e,null)))
test("Rechaza otra cuenta",()=>assert.throws(()=>validar(c,"2026-03",l,{...e,cuenta:"456"},null)))
test("Rechaza descuadre",()=>assert.throws(()=>validar(c,"2026-03",{...l,saldoFinal:400},e,null)))
test("Alerta duplicados",()=>assert.match(validar(c,"2026-03",{...l,saldoFinal:1000,movimientos:[mov("l"),mov("k")]},e,null)[0],/duplicados/))


import * as XLSX from "xlsx"
import {parseLibroSigam} from "./src/parsers/parseLibroSigam"
test("Fechas cortas, completas y seriales de Excel",()=>{
 assert.equal(fechaOrigen("1/3/26","2026-04"),"2026-03-01")
 assert.equal(fechaOrigen("1-3-2026","2026-04"),"2026-03-01")
 assert.equal(fechaOrigen("46023","2026-04"),"2026-01-01")
 assert.throws(()=>validar(c,"2026-03",l,{...e,movimientos:[mov("a",500,"pago","28/02")]},null))
})
test("El comprobante SIGAM desempata importes idénticos",()=>{
 const wb=XLSX.utils.book_new()
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([
 ["Cuenta",null,null,null,null,null,"Saldo anterior","Fecha","Débito","Crédito","Saldo"],
 ["111","Banco",null,null,null,null,0,null,null,null,1000,"D"],
 ["101","Carlos",null,"A",null,"87654",null,"01/03/2026",500,0,500,"D"],
 ["101","Carlos",null,"A",null,"23456",null,"01/03/2026",500,0,1000,"D"]
 ]),"SIGAM")
 const l=parseLibroSigam(wb)
 assert.equal(l.movimientos.length,2)
 assert.equal(rec(l.movimientos).cruzados[0].libroIds[0],"L1")
})
test("Una hoja desconocida no se acepta como libro",()=>{
 const wb=XLSX.utils.book_new()
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([["Dato"]]),"Datos")
 assert.throws(()=>parseLibroSigam(wb))
})

import {requiereCarga,ultimoMesVencido} from "./src/engine/inicio"
test("Las cuentas nuevas programadas no requieren migración antes ni después del inicio",()=>{
 const c={saldoInicialPendiente:true,periodoInicio:"2026-11"}
 for(const p of ["2026-10","2026-11","2026-12"])assert.equal(requiereCarga(c,false,p),false)
 assert.equal(ultimoMesVencido(new Date(2027,0,7)),"2026-12")
})
test("Se conserva el aviso de migración pendiente solo mientras falta historial",()=>{
 assert.equal(requiereCarga({saldoInicialPendiente:true},false,"2026-11"),true)
 assert.equal(requiereCarga({saldoInicialPendiente:true},true,"2026-11"),false)
 assert.equal(requiereCarga({saldoInicialPendiente:false},false,"2026-11"),false)
})
import {clasificarPorNaturaleza,recalcularSaldoPendiente} from "./src/engine/reconciliar"
import {calcularResto,proyeccion} from "./src/engine/cierre"
const banco=(...args:Parameters<typeof mov>)=>({...mov(...args),origen:"extracto"})
const partida=(id,valorAbsoluto,tipo="CBNL")=>({id,valorAbsoluto,tipo,matched:false,descripcion:"Anterior"})
const ejecutar=(extra={})=>reconciliar({cuentaId:"prueba",periodo:"2026-11",movimientosExtracto:[],movimientosLibro:[],saldoLibro:0,saldoExtracto:0,intereses:0,partidasAnteriores:[],creadoPor:"prueba",version:1,...extra})
test("Los intereses del detalle se incluyen una sola vez aunque el resumen esté a cero",()=>{
 for(const intereses of [0,12.53]){
 const r=ejecutar({intereses,movimientosExtracto:[banco("a",2.52,"ABONO INTERESES CUENTA CTE"),banco("b",10.01,"ABONO INTERESES CUENTA CTE")],saldoExtracto:12.53})
 assert.equal(r.interesesMes,12.53)
 assert.equal(r.abonosIntereses.length,2)
 assert.equal(r.pendientesExtracto.length,0)
 assert.equal(r.saldoPendiente,0)
 }
})
test("Los débitos de intereses no desaparecen",()=>{
 const r=ejecutar({movimientosExtracto:[banco("e",-4,"COBRO INTERESES")],saldoExtracto:-4})
 assert.equal(r.pendientesExtracto.length,1)
 assert.equal(clasificarPorNaturaleza(r).saldoPendiente,0)
})
test("Ni los cruces individuales ni los grupos absorben centavos",()=>{
 assert.equal(rec([mov("a",499.99)]).cruzados.length,0)
 assert.equal(rec([mov("a",250),mov("b",250.01)]).cruzados.length,0)
})
test("Solo se propone una partida previa única del signo correcto",()=>{
 const run=partidasAnteriores=>ejecutar({movimientosLibro:[mov("l",60)],partidasAnteriores}).sugerencias.length
 assert.equal(run([partida("1",30),partida("2",30)]),0)
 assert.equal(run([partida("1",60,"PBNL")]),0)
 assert.equal(run([partida("1",60),partida("2",60)]),0)
 assert.equal(run([partida("1",60)]),1)
})
test("CBNL suma al lado del banco. El remanente mantiene los centavos",()=>{
 const b=[banco("e",362000)],l=[mov("l",361945)]
 assert.deepEqual(calcularResto(b,l,[partida("p",55)]).restante,{tipo:"CBNL",valor:110})
 assert.equal(calcularResto(b,l,[partida("p",55,"CLNB")]).restante,null)
 assert.equal(calcularResto(b,[mov("l",361999.99)],[]).restante.valor,0.01)
})
test("Clasificación natural conserva la diferencia de apertura y no oculta faltantes",()=>{
 for(const dif of [0,-0.63,-73532.23]){
 const r=ejecutar({saldoInicialBanco:100000,saldoInicialLibro:100000+dif,saldoLibro:100050+dif,saldoExtracto:100080,
 movimientosExtracto:[banco("e",100),banco("e2",-20)],movimientosLibro:[mov("l",60),mov("l2",-10)]})
 assert.equal(r.diferenciaApertura,dif)
 assert.equal(proyeccion(r),dif)
 const fin=clasificarPorNaturaleza(r)
 assert.deepEqual(fin.partidasConciliatorias.map(x=>x.tipo),["CBNL","PBNL","CLNB","PLNB"])
 assert.equal(fin.saldoPendiente,dif)
 assert.equal(fin.estado==="CONCILIADA",Math.abs(dif)<1)
 }
})
test("Cero neto con movimientos pendientes exige revisión",()=>{
 const r=ejecutar({movimientosExtracto:[banco("1",200),banco("2",-200)]})
 assert.notEqual(r.estado,"CONCILIADA")
 assert.equal(clasificarPorNaturaleza(r).estado,"CONCILIADA")
})

import {identificarCuenta} from "./src/engine/archivos"
import {parseExtractoAgrario} from "./src/parsers/parseExtractoAgrario"
import {parseExtractoBancolombia} from "./src/parsers/parseExtractoBancolombia"
import {parseExtractoDavivienda} from "./src/parsers/parseExtractoDavivienda"

const ejemplo={id:"a",enlace:"0482-6 Bancolombia Cte",banco:"Bancolombia",numeroCuenta:"123404826"}
test("Nombres de cuatro cifras, incluidos los ceros y la etiqueta anterior",()=>{
  for(const c of [ejemplo,{...ejemplo,numeroCuenta:undefined}]){
    for(const prefijo of ["0482","4826"]){
      assert.equal(identificarCuenta(prefijo+"_Libros.xlsx",[c]).id,"a")
      assert.equal(identificarCuenta(prefijo+"_Extractos_Bancolombia.xlsx",[c],{banco:"Bancolombia",cuenta:"123404826"}).id,"a")
    }
  }
  assert.equal(identificarCuenta("123404826_Libro_SIGAM.xlsx",[ejemplo]).id,"a")
})
test("No elige arbitrariamente si hay ambigüedad o contradicción",()=>{
 const otra={...ejemplo,id:"b",numeroCuenta:"567804826"}
 assert.equal(identificarCuenta("4826_Libros.xlsx",[ejemplo,otra]).id,"")
 assert.equal(identificarCuenta("9999_Extractos_Bancolombia.xlsx",[ejemplo],{banco:"Bancolombia",cuenta:ejemplo.numeroCuenta}).id,"")
 assert.equal(identificarCuenta("4826_Extractos_Bancolombia.xlsx",[ejemplo],{banco:"Bancolombia",cuenta:otra.numeroCuenta}).id,"")
 assert.equal(identificarCuenta("4826_Extractos_Agrario.xls",[ejemplo,{...otra,banco:"Agrario"}],{banco:"Agrario",cuenta:""}).id,"b")
})
function planilla(filas){
 const wb=XLSX.utils.book_new()
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(filas),"Datos")
 return wb
}
test("SIGAM sin movimientos conserva el saldo inicial e impide cambios sin soporte",()=>{
 const libro=(a,b)=>parseLibroSigam(planilla([["Cuenta",null,null,null,null,null,"Saldo anterior","Fecha"],["100","Banco",null,null,null,null,a,null,null,null,b,"D"]]))
 for(const a of [0,2500.32]){
   assert.equal(libro(a,a).movimientos.length,0)
   assert.equal(libro(a,a).saldoFinal,a)
 }
 assert.throws(()=>libro(0,100))
})
test("Bancolombia sin movimientos verifica abonos y cargos aunque el neto sea cero",()=>{
 const leer=(a,t)=>parseExtractoBancolombia(planilla([["CLIENTE"],["Ejemplo"],["DESDE"],["2026/10/31","2026/11/30",null,"123404826"],["SALDO ANTERIOR"],[a,t,t,a,0,0,0],["FECHA"],[null,"FIN ESTADO DE CUENTA"]]))
 for(const a of [0,405.8])assert.equal(leer(a,0).saldoActual,a)
 assert.throws(()=>leer(0,10))
 assert.throws(()=>leer(null,0))
})
test("Davivienda admite el resumen sin actividad y rechaza datos incompletos",()=>{
 const txt="INFORME DEL MES: NOVIEMBRE /2026\nSaldo Anterior $ 300.00\nNuevo Saldo $ 300.00\n"
 for(const t of ["  TOTAL $ 0.00 $ 0.00","Más Créditos $ 0.00\nMenos Débitos $ 0.00","SIN MOVIMIENTOS"]){
   assert.equal(parseExtractoDavivienda(txt+t).movimientos.length,0)
 }
 assert.throws(()=>parseExtractoDavivienda(txt))
 assert.throws(()=>parseExtractoDavivienda(txt+"  TOTAL $ 1.00 $ 1.00"))
})
test("Banco Agrario conserva el saldo, rechaza diferencias y fechas no leídas",async()=>{
 const leer=(a,b,fila=[])=>parseExtractoAgrario(new File([XLSX.write(planilla([["MES","NOVIEMBRE","AÑO","2026"],["SALDO ANTERIOR",a],["SALDO ACTUAL",b],["DIA","DESCRIPCION","VALOR","SALDO"],fila]),{type:"buffer",bookType:"xlsx"})],"0482_Extractos_Agrario.xlsx"))
 for(const a of [0,550.45])assert.equal((await leer(a,a)).extracto.saldoActual,a)
 await assert.rejects(leer(0,10))
 await assert.rejects(leer(0,0,["31-X","Texto",12,12]))
})
test("Un período sin movimientos no elimina las partidas anteriores",()=>{
 const r=ejecutar({saldoExtracto:55,partidasAnteriores:[partida("prev",55)]})
 assert.equal(r.partidasConciliatorias.length,1)
 assert.equal(r.estado,"CONCILIADA")
})
import {cambiarClasificacion,revertirClasificacion} from "./src/engine/reconciliar"
test("Contador incluye partidas y resta al centavo",()=>{
 const c=calcularResto([banco("E1",362000)],[mov("L1",361945)],[partida("p",55,"CLNB")])
 assert.equal(c.cantidad,3)
 assert.equal(c.diferencia,0)
 assert.equal(calcularResto([banco("E1",2)],[mov("L1",2.01)],[]).diferencia,-0.01)
})
test("Editar y quitar clasificación conserva el movimiento original",()=>{
 const m=banco("E1",500)
 const r=clasificarPorNaturaleza(ejecutar({movimientosExtracto:[m]}))
 const id=r.partidasConciliatorias[0].id
 const editado=cambiarClasificacion(r,id,"CLNB","Corrección")
 assert.equal(editado.partidasConciliatorias[0].tipo,"CLNB")
 const fin=revertirClasificacion(JSON.parse(JSON.stringify(editado)),id)
 assert.deepEqual(fin.pendientesExtracto,[m])
 assert.equal(fin.partidasConciliatorias.length,0)
})

import {detalleImpresion} from "./src/utils/detalleImpresion"
test("Impresión recupera la fecha sin duplicar la descripción del Excel",()=>{
 const p={...partida("x",500),descripcion:"17/11/2026 — Pago"}
 assert.equal(detalleImpresion(p,ejecutar()).linea,"17/11/2026 — Pago")
 const conOriginal={...p,descripcion:" ",clasificacion:{original:mov("L1"),motivo:""}}
 assert.equal(detalleImpresion(conOriginal,ejecutar()).linea,"01/03/2026 — Pago 23456")
})
test("Impresión identifica el corte sin atribuirlo al movimiento",()=>{
 const p={...partida("x",500),fecha:"31/02/2024"}
 assert.equal(detalleImpresion(p,ejecutar({periodo:"2024-02"})).linea,"Corte 29/02/2024 (sin fecha original) — Anterior")
 assert.equal(detalleImpresion({...p,fecha:"31/12"},ejecutar()).linea,"31/12/2025 — Anterior")
})

import {calcularTotales} from "./src/engine/totales"
test("Los saldos parciales conservan la diferencia firmada en ambos orígenes",()=>{
 for(const [b,l,tipo,valor] of [[362000,361945,"CBNL",55],[-90,-100,"PLNB",10],[100,-100,"CBNL",200],[-3.12,10.04,"PBNL",13.16],[1,1.01,"CLNB",0.01]]){
   const c=calcularResto([banco("E1",b)],[mov("L1",l)],[])
   assert.deepEqual(c.restante,{tipo,valor})
   assert.equal(!!c.alternativa,b*l<0)
   for(const saldo of [c.restante,c.alternativa].filter(Boolean)){
     assert.equal(calcularTotales({saldoLibro:l,saldoExtracto:b,partidasConciliatorias:[partida("p",saldo.valor,saldo.tipo)]}).saldoPendiente,0)
   }
 }
})

import {filtrarPorTipo} from "./src/utils/filtroPartidas"
import {confirmarSugerencia} from "./src/engine/reconciliar"
test("Filtrar por tipo conserva el orden, los registros completos y los cruces mixtos",()=>{
 const filas=[["CLNB","PLNB","PLNB"],["REND"],[],["PLNB"]]
 const filtro=tipo=>filtrarPorTipo(filas,tipo,x=>x)
 assert.deepEqual(filtro("PLNB").visibles,[filas[0],filas[3]])
 assert.equal(filtro("PLNB").cantidades.get("PLNB"),2)
 assert.deepEqual(filtro("Sin tipo").visibles,[filas[2]])
 assert.equal(filtro("PBNL").visibles.length,0)
 assert.equal(filtro("").visibles.length,4)
})
test("Confirmar sugerencias filtradas mantiene la partida oculta",()=>{
 const ps=[partida("a",100,"PLNB"),partida("b",200,"CLNB")]
 const ms=[banco("E1",-100),banco("E2",200)]
 const sugerencias=ps.map((p,i)=>({id:p.id,partidaIds:[p.id],movimientos:[ms[i]],origen:"extracto"}))
 let r={...ejecutar(),pendientesExtracto:ms,partidasConciliatorias:ps,sugerencias}
 const filtro=filtrarPorTipo(sugerencias,"PLNB",s=>ps.filter(p=>s.partidaIds.includes(p.id)).map(p=>p.tipo))
 for(const s of filtro.visibles)r=confirmarSugerencia(r,s.id,"prueba")
 assert.deepEqual(r.sugerencias.map(s=>s.id),["b"])
 assert.deepEqual(r.partidasConciliatorias,[ps[1]])
 assert.deepEqual(r.pendientesExtracto,[ms[1]])
})

import {compararLibros,indicadores,regularizar,revisarLibro} from "./src/engine/continuidad"
test("SIGAM de una fila detecta la cuenta, el comprobante, los centavos y el saldo",()=>{
 const l=parseLibroSigam(planilla([
 ["Cuenta",null,"Nombre","Detalle","Doc","Doc","Fte","Comp","Saldo\nAnterior","Débito",null,"Crédito","Saldo Actual"],
 [null,"111","4-100-2211 Cuenta",null,null,null,null,null,10,null,null,null,10,"D"],
 ["111",null,"SIN TERCERO","Consignación","34","34","2","34","29/10/2026",15.65,null,0,25.65,"D"],
 ["111","123","Proveedor","Pago","36","36","2","36","30/10/2026",0,null,1.12,24.53,"D"]
 ]))
 assert.equal(l.saldoAnterior,10)
 assert.equal(l.saldoFinal,24.53)
 assert.deepEqual(l.movimientos.map(x=>x.valor),[15.65,-1.12])
 assert.equal(l.movimientos[0].referencia,"34 34")
 revisarLibro(l,"2026-10","2211")
 assert.throws(()=>revisarLibro(l,"2026-09"))
 assert.throws(()=>revisarLibro(l,"2026-10","5566"))
})
test("Comparación sin reutilizar duplicados ni depender del número de fila",()=>{
 const m=(ref,v)=>({...mov("l",v),referencia:ref})
 const c=compararLibros([m("1",12),m("1",12),m("2",17)],[m("3",19),m("1",12),m("1",12.01)])
 assert.deepEqual(c.map(x=>x.tipo),["Modificado","Solo en original","Solo en actualizado"])
})
test("Apertura separada, ajuste previo sin duplicar y regularización auditable",()=>{
 const previo=ejecutar({saldoLibro:100,saldoExtracto:146})
 previo.ajusteAproximacion={valor:-4}
 const p=partida("prev-arr-1",50)
 const r=ejecutar({previo,saldoInicialLibro:145.5,saldoInicialBanco:146,saldoLibro:145.5,saldoExtracto:146,partidasAnteriores:[p]})
 assert.equal(r.apertura.previo.ajuste,-4)
 assert.deepEqual(indicadores(r),{heredada:49.5,mes:0,final:49.5})
 const perfil={uid:"demo",rol:"administrador",nombre:"Admin"}
 assert.throws(()=>regularizar(r,p.id,null,"",perfil))
 assert.throws(()=>regularizar(r,p.id,null,"soporte",{...perfil,rol:"auxiliar"}))
 const nuevo=regularizar(r,p.id,{...p,valorAbsoluto:49.5},"soporte",perfil)
 assert.equal(nuevo.regularizaciones[0].efecto,-0.5)
 const fin=regularizar(nuevo,p.id,null,"ya registrado",perfil)
 assert.deepEqual(indicadores(fin),{heredada:-0.5,mes:0,final:-0.5})
 assert.equal(r.partidasConciliatorias.length,1)
 assert.equal(fin.regularizaciones.length,2)
})

import {pendientesGestion,agruparCuentas,ultimoPeriodo} from "./src/engine/antiguedad"
test("Antigüedad excluye cuentas vacías y rendimientos sin alterar el informe original",()=>{
 const r=ejecutar({intereses:200})
 assert.deepEqual(pendientesGestion(null),[])
 assert.deepEqual(pendientesGestion(r),[])
 assert.equal(r.partidasConciliatorias.length,1)
 const mixto={...r,partidasConciliatorias:[...r.partidasConciliatorias,partida("a",120,"PLNB")],pendientesLibro:[mov("b",55)]}
 assert.deepEqual(pendientesGestion(mixto).map(a=>a.tipo),["PLNB","CLNB"])
 assert.equal(mixto.partidasConciliatorias.length,2)
})
test("Rangos por cuenta sin mezclar cuentas del mismo banco ni duplicar límites",()=>{
 const filas=[0,30,31,60,61,90,91,NaN].map((dias,i)=>({c:{id:"1",enlace:"1",banco:"Agrario"},dias,a:partida(String(i),10.01)}))
 filas.push({...filas[1],c:{id:"2",enlace:"2",banco:"Agrario"}})
 const grupos=agruparCuentas(filas,[30,60,90])
 assert.equal(grupos.length,2)
 assert.deepEqual(grupos[0].rangos,[2,2,2,1,1])
 assert.equal(grupos[0].total,8008)
 assert.equal(grupos[1].detalle.length,1)
})
test("Consulta la última conciliación hasta el período elegido sin tomar meses posteriores",()=>{
 const h=["2026-12","2026-01","2026-10"].map(periodo=>({periodo}))
 assert.equal(ultimoPeriodo(h,"2026-11"),"2026-10")
 assert.equal(ultimoPeriodo(h,"2026-12"),"2026-12")
 assert.equal(ultimoPeriodo(h,"2025-12"),"")
})

import {gestionVigente,cuentasGestionadas} from "./src/engine/antiguedad"
import {numeroAgrario} from "./src/parsers/parseExtractoAgrario"
test("La gestión se evalúa en toda la cuenta y la solución solo rige para su conciliación",()=>{
 const g={periodo:"2026-11",fecha:"21/12/2026",solucion:"2026-12-21",ciclo:"A"}
 assert.equal(gestionVigente([g],"2026-11","A"),g)
 assert.equal(gestionVigente([g],"2026-12","A"),undefined)
 assert.equal(gestionVigente([g],"2026-11","B"),undefined)
 const c={id:"a"}
 assert.equal(cuentasGestionadas([{c,g},{c}]).has("a"),false)
 assert.equal(cuentasGestionadas([{c,g},{c,g}]).has("a"),true)
})
test("Asignación por número de cuenta interno en libros y extractos con nombres genéricos",()=>{
 const lista=[{id:"a",banco:"Agrario",enlace:"2256-1 Filandia"}]
 const cuenta=numeroAgrario("NÚMERO DE CUENTA\nDIRECCIÓN | 454453022561\nRESUMEN DE MOVIMIENTO")
 assert.equal(cuenta,"454453022561")
 assert.equal(identificarCuenta("Reporte.xlsx",lista,undefined,"4-5445-302256-1").id,"a")
 assert.equal(identificarCuenta("2026_noviembre.xls",lista,{banco:"Agrario",cuenta}).id,"a")
 assert.equal(identificarCuenta("Reporte.xlsx",lista).id,"")
 assert.equal(identificarCuenta("Reporte.xlsx",[...lista,{...lista[0],id:"b"}],undefined,cuenta).id,"")
})

import {estadoGestion,gestionVencida} from "./src/engine/antiguedad"
test("Alertas incluye solo compromisos vencidos sin solución desde el día siguiente al plazo",()=>{
 const g={plazo:"2026-11-30",solucion:""}
 assert.equal(gestionVencida(g,"2026-11-30"),false)
 assert.equal(gestionVencida(g,"2026-12-01"),true)
 assert.equal(gestionVencida({...g,solucion:"2026-12-01"},"2026-12-02"),false)
 assert.equal(gestionVencida({...g,plazo:""},"2026-12-01"),false)
})

test("Las parciales conservan la alerta de vencimiento hasta la solución completa",()=>{
 const dia="2026-12-01"
 const g={plazo:"2026-11-30",solucion:"",fechaParcial:"2026-11-29"}
 assert.equal(estadoGestion(undefined,dia),"Sin gestión")
 assert.equal(estadoGestion(g,dia),"Parcial")
 assert.equal(gestionVencida(g,dia),true)
 const resuelta={...g,solucion:dia}
 assert.equal(estadoGestion(resuelta,dia),"Solucionada")
 assert.equal(gestionVencida(resuelta,dia),false)
})

import * as entre from "./src/engine/entreCuentas"
const origen:entre.Item={cuenta:"A",nombre:"A",banco:"Agrario",periodo:"2026-11",ciclo:"inicial",version:1,fecha:"2026-11-01",valor:10001,texto:"Consignación",ref:"REF123",tipo:"CBNL",k:"1"}
const destino:entre.Item={...origen,tipo:"CLNB",cuenta:"B",nombre:"B",k:"2"}
test("Cruces entre cuentas respetan naturaleza, cuenta, fecha, centavos y filtros",()=>{
 const buscar=(x:Partial<entre.Item>,op={})=>entre.detectar([origen,{...destino,...x}],{...entre.inicial,...op},[]).lista
 assert.equal(buscar({})[0].nivel,"Muy alta")
 for(const x of [{cuenta:"A"},{tipo:"PLNB" as const},{tipo:"CBNL" as const},{valor:10002},{fecha:"2025-11-01"}])assert.equal(buscar(x).length,0)
 assert.equal(buscar({valor:10002},{tolerancia:0.01})[0].delta,-1)
 assert.equal(buscar({fecha:""})[0].nivel,"Baja")
 assert.equal(buscar({fecha:"2026-10-31",periodo:"2026-10"})[0].nivel,"Alta")
 assert.equal(buscar({},{mismo:false}).length,0)
 assert.equal(buscar({},{activo:false}).length,0)
 assert.equal(buscar({g:{solucion:"2026-11-30"} as any}).length,0)
})
test("Sumas exactas en ambas direcciones, alternativas y descartes sin doble conteo",()=>{
 const partes=[3000,4000,3001].map((valor,i)=>({...destino,valor,k:"d"+i}))
 const xs=[origen,...partes]
 const buscar=(xs:entre.Item[],max=3)=>entre.detectar(xs,{...entre.inicial,max},[]).lista
 assert.equal(buscar(xs).length,1)
 assert.equal(buscar(xs,2).length,0)
 assert.equal(buscar(xs.map((x,i)=>({...x,tipo:i?"PBNL":"PLNB"}))).length,1)
 const lista=buscar([...xs,destino])
 assert.equal(lista.length,2)
 assert.equal(entre.estadisticas(lista).potencial,10001)
 const desc={estado:"Descartada",clave:lista[0].clave,claves:lista[0].xs.map(x=>x.k)} as entre.Decision
 const filtrada=entre.detectar([...xs,destino],entre.inicial,[desc]).lista
 assert.equal(filtrada.filter(c=>c.estado==="Pendiente").length,1)
})

test("El buscador incluye cruces con desglose sin ofrecerlos para una nueva relación",()=>{
 const m={fecha:"2026-11-02",descripcion:"Transferencia",referencia:"001920",valor:100.01,origen:"extracto",id:"e",matched:true}
 const filas=[{c:{id:"A",enlace:"Agrario",banco:"Agrario"},ultima:{periodo:"2026-11",version:1,pendientesExtracto:[],pendientesLibro:[],partidasConciliatorias:[],cruzados:[{extractoMovs:[m],libroMovs:[{...m,origen:"libro"}]}]}}] as unknown as entre.FilaCuenta[]
 const items=entre.inventario(filas,new Map())
 assert.equal(items.length,0)
 const encontrados=entre.consultarValor(filas,items,10001)
 assert.deepEqual(encontrados.map(x=>x.origen),["Banco","Libro"])
 assert.ok(encontrados.every(x=>x.estado.includes("solo consulta")))
 assert.equal(entre.consultarValor(filas,items,10000).length,0)
})
