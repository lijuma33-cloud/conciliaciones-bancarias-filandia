import type {Cuenta,ExtractoNormalizado} from "../types/domain"

const digitos=(s:string)=>s.replace(/\D/g,"")
const completo=(s:string)=>digitos(s).replace(/^0+/,"")
type Ficha=Pick<Cuenta,"numeroCuenta"|"enlace"|"banco"|"id">

// Hay cuentas migradas sin numeroCuenta cuyo enlace empieza por 0482-6.
function codigos(c:Ficha){
  const numero=digitos(c.numeroCuenta||"")
  const etiqueta=c.enlace?.match(/(?:^|\D)(\d{4,})(?:-(\d))?(?!\d)/)
  const lista=[numero,numero.slice(-4)]
  if(etiqueta&&(!numero||numero.endsWith(etiqueta[1]+(etiqueta[2]??"")))){
    const [,principal,verificador=""]=etiqueta
    lista.push(principal.slice(-4),(principal+verificador).slice(-4))
  }
  if(c.numeroCuenta?.match(/-\d$/)||(c.banco==="Bancolombia"&&numero.length>=5))lista.push(numero.slice(-5,-1))
  return lista.filter(n=>n.length>=4)
}

export function identificarCuenta(nombre:string,cuentas:Ficha[],extracto?:Pick<ExtractoNormalizado,"banco"|"cuenta">,cuentaLibro?:string){
  const base=nombre.replace(/\.[^.]+$/,"")
  const codigo=base.match(/(?:^|\D)(\d{4,})(?!\d)/)?.[1]
  const numero=digitos(extracto?.cuenta||cuentaLibro||"")
  const banco=extracto?.banco
  const posibles=cuentas.filter(c=>!banco||c.banco===banco)
  const porNombre=posibles.filter(c=>codigo&&codigos(c).includes(codigo))
  const porDocumento=numero.length>=4?posibles.filter(c=>{
    const registrado=digitos(c.numeroCuenta||"")
    if(registrado.length>5&&numero.length>5)return completo(registrado)===completo(numero)
    if(!registrado&&/^\d{4}-\d\b/.test(c.enlace)&&numero.length>=5)return numero.endsWith(digitos(c.enlace.slice(0,6)))
    return codigos(c).includes(numero.slice(-4)) ||
      ((c.banco==="Bancolombia"||c.banco==="Agrario")&&numero.length>=5&&codigos(c).includes(numero.slice(-5,-1)))
  }):[]
  const candidatas=numero.length>=4?porDocumento:porNombre
  if(candidatas.length>1)return {id:"",aviso:"Hay varias cuentas con esa terminación. Seleccione la correcta."}
  const elegida=candidatas[0]
  if(!elegida)return {id:"",aviso:"Sin coincidencia única. Revise y asigne la cuenta."}
  if(numero&&codigo&&/^\d{4}_(?:libros?|extractos?)(?:_|$)/i.test(base)&&!porNombre.includes(elegida))
    return {id:"",aviso:"El nombre y el número del documento no coinciden. Revise la cuenta."}
  return {id:elegida.id,aviso:""}
}
