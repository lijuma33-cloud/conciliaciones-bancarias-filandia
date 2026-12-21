import type { ReactNode } from "react"

export function Paso({titulo,detalle,children,abierto=false}:{
  titulo:string
  detalle?:ReactNode
  children:ReactNode
  abierto?:boolean
}){
  return <details className="paso" open={abierto}>
    <summary><span>{titulo}</span>{detalle!=null&&<small>{detalle}</small>}</summary>
    <div className="contenido-paso">{children}</div>
  </details>
}
