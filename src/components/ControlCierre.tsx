import type {ResultadoConciliacion} from "../types/domain"
import {proyeccion,tipoNatural} from "../engine/cierre"
import {fmtCOP} from "../utils/normalizacion"

export function ControlCierre({r,seleccion,clasificar}:{r:ResultadoConciliacion,seleccion:boolean,clasificar:()=>void}){
  const pendientes=[...r.pendientesExtracto,...r.pendientesLibro]
  const estimado=proyeccion(r)
  const sugeridos=new Set(r.sugerencias?.flatMap(s=>s.movimientos.map(m=>m.id)))
  const abonos=r.abonosIntereses??[]
  return <section className="control-cierre">
    {r.interesesMes!=null&&<>
      <details>
        <summary>Rendimientos del mes · {fmtCOP(r.interesesMes)} {abonos.length>0&&(" · "+abonos.length+" abonos")}</summary>
        {abonos.map(m=><p key={m.id}>{m.fecha} · {m.descripcion} · <b>{fmtCOP(m.valor)}</b></p>)}
      </details>
      {r.interesesResumen!=null&&r.interesesResumen!==r.interesesMes&&<p role="status">El resumen bancario indica {fmtCOP(r.interesesResumen)}. Se usó la suma de los abonos del detalle una sola vez.</p>}
    </>}
    {r.diferenciaApertura!=null&&r.diferenciaApertura!==0&&<p><strong>Diferencia de apertura · {fmtCOP(r.diferenciaApertura)}</strong> al comparar los saldos iniciales con las partidas anteriores. Revise el cierre del mes previo.</p>}
    {pendientes.length>0?<details>
      <summary>Sin cruce exacto confirmado · {r.pendientesExtracto.length} del banco y {r.pendientesLibro.length} del libro</summary>
      <table className="tabla-resumen"><thead><tr><th>Origen</th><th>Fecha</th><th>Descripción</th><th>Valor</th><th>Naturaleza</th></tr></thead>
      <tbody>{pendientes.map(m=><tr key={m.origen+m.id}><td>{m.origen==="extracto"?"Banco":"Libro"}</td><td>{m.fecha}</td><td>{m.descripcion}{sugeridos.has(m.id)&&" · Sugerencia pendiente"}</td><td>{fmtCOP(m.valor)}</td><td>{tipoNatural(m)}</td></tr>)}</tbody></table>
      <p>Diferencia prevista al clasificar todos los movimientos de esta lista <strong>{fmtCOP(estimado)}</strong>.</p>
      <button disabled={seleccion||!!sugeridos.size} onClick={clasificar}>Clasificar los {pendientes.length} pendientes por naturaleza</button>
      {seleccion||sugeridos.size>0?<p>Resuelva las sugerencias y la selección manual antes de clasificar en grupo.</p>:<p>Haga primero los cruces manuales. La clasificación incluye toda la lista, incluso si hay filtros.</p>}
    </details>:<p>{r.saldoPendiente===0?"Sin movimientos pendientes. La diferencia es cero.":r.estado==="CONCILIADA"?"Conciliada dentro de tolerancia. Diferencia visible de "+fmtCOP(r.saldoPendiente)+".":"Sin movimientos pendientes. Revise la diferencia de "+fmtCOP(r.saldoPendiente)+" antes de cerrar."}</p>}
  </section>
}
