import {Link,useLocation} from "react-router-dom"

const enlaces=[
 ["/","Inicio","M3 10 12 3l9 7v11h-6v-7H9v7H3Z"],
 ["/centro","Gestión mensual","M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z"],
 ["/centro?vista=Carga+masiva","Carga masiva","M12 16V3m-6 6 6-6 6 6M4 15v5h16v-5"],
 ["/centro?vista=Borradores","Borradores","M13 4H4v16h16v-9M9 15l4-1 8-8-3-3-8 8Z"],
 ["/centro?vista=Partidas","Partidas","M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10"],
 ["/centro?vista=Alertas","Alertas","M5 16V10a7 7 0 0 1 14 0v6l2 2H3ZM10 21h4"],
 ["/verificaciones","Verificaciones","M20 12v8H4V4h11M9 11l4 4 8-10"],
 ["/rendimientos","Rendimientos","M3 3v18h18M7 15l5-5 3 3 6-8m-6 0h6v6"],
 ["/centro?vista=Asistente","Asistente","M3 4h18v13H9l-6 4ZM8 9h8m-8 4h5"],
 ["/centro?vista=Papelera","Papelera","M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"],
 ["/configuracion","Configuración","M3 7h5m4 0h9M3 17h10m4 0h4M8 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0"],
 ["/usuarios","Usuarios","M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 6 0 0 1 16 0"]
]
export function Navegacion({admin}:{admin:boolean}){
 const {pathname,search}=useLocation()
 const vista=new URLSearchParams(search).get("vista")||"Resumen"
 return <nav className="nav-principal" aria-label="Menú principal">
 {enlaces.filter(([,nombre])=>admin||!["Usuarios","Papelera"].includes(nombre)).map(([to,nombre,d])=>{
 const activo=pathname===to.split("?")[0]&&(pathname!=="/centro"||vista===(new URLSearchParams(to.split("?")[1]).get("vista")||"Resumen"))
 return <Link to={to} key={to} aria-current={activo?"page":undefined} className={activo?"activo":""}>
 <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d}/></svg>{nombre}</Link>
 })}
 </nav>
}
