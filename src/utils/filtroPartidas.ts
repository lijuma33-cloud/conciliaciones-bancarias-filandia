export function filtrarPorTipo<T>(filas:T[],tipo:string,tipos:(fila:T)=>string[]){
  const cantidades=new Map<string,number>()
  const visibles=filas.filter(fila=>{
    const categorias=new Set(tipos(fila))
    if(!categorias.size)categorias.add("Sin tipo")
    for(const categoria of categorias) cantidades.set(categoria,(cantidades.get(categoria)??0)+1)
    return !tipo||categorias.has(tipo)
  })
  return {visibles,cantidades}
}
