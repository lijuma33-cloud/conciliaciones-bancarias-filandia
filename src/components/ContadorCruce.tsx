import type {calcularResto} from "../engine/cierre"
import {fmtCOP} from "../utils/normalizacion"
export function ContadorCruce({c,editando,confirmar,cancelar,quitar,ocupado,justificacion,escribir}:{
  justificacion:string,escribir:(texto:string)=>void,
  c:ReturnType<typeof calcularResto>,editando:boolean,confirmar:()=>void,cancelar:()=>void,
  quitar:(origen:"extracto"|"libro"|"partida",id:string)=>void,ocupado:boolean
}){
  const exacto=c.cantidad>=2&&c.diferencia===0
  return <aside className={"contador-cruce no-imprimir"+(exacto?" exacto":"")} aria-label="Selección del cruce">
    <details><summary>{editando?"Editando · ":""}{c.cantidad} seleccionados</summary>
      <div className="lista-seleccion">
        {[...c.movsExtracto,...c.movsLibro].map(m=><button key={m.id} onClick={()=>quitar(m.origen,m.id)}>
          {m.origen==="libro"?"Libro":"Banco"} · {m.fecha} · {m.descripcion} · {fmtCOP(m.valor)} ×
        </button>)}
        {c.partidas.map(p=><button key={p.id} onClick={()=>quitar("partida",p.id)}>
          {p.tipo} · {p.descripcion} · {fmtCOP(p.valorAbsoluto)} ×
        </button>)}
      </div>
    </details>
    <div className="sumas-cruce" aria-live="polite">
      <span>Banco + partidas<b>{fmtCOP(c.banco)}</b></span>
      <span>Libro + partidas<b>{fmtCOP(c.libro)}</b></span>
      <span>{exacto?"✓ Cruce exacto":"Banco − libro"}<b>{fmtCOP(c.diferencia)}</b></span>
    </div>
    {c.signosOpuestos?<strong>Signos opuestos · revisar saldo</strong>:c.restante&&c.cantidad>=2?<span>Resto {c.restante.tipo} · {fmtCOP(c.restante.valor)}</span>:null}
    <input className="motivo-cruce" value={justificacion} onChange={e=>escribir(e.target.value)} aria-label="Justificación del cruce" placeholder="Justificación (opcional)" />
    <div className="botones-cruce">
      <button disabled={ocupado||c.cantidad<2} onClick={confirmar}>
        {editando?"Aplicar cambios":c.restante&&c.cantidad>=2?"Cruzar con saldo":"Confirmar cruce"}
      </button>
      <button onClick={cancelar}>{editando?"Cancelar edición":"Limpiar"}</button>
    </div>
  </aside>
}
