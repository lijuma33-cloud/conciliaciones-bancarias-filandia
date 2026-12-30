// Adaptador exclusivo para la demostración local. Sin servicios externos.
const key="fil.demo.v1"+(typeof window==="undefined"?"":".cruces")
const read=()=>JSON.parse(localStorage.getItem(key)||"{}")
const subs=new Set()
const write=x=>{localStorage.setItem(key,JSON.stringify(x));for(const fn of subs)fn()}
export const initializeFirestore=()=>"",connectFirestoreEmulator=()=>{},serverTimestamp=()=>new Date().toISOString(),deleteField=()=>undefined
export const collection=(...args)=>args.filter(Boolean).join("/")
export const doc=(...args)=>args.length===1?args[0]+"/"+crypto.randomUUID():collection(...args)
const snapshot=(ref,obj)=>({ref,id:ref.split("/").pop(),exists:()=>!!obj[ref],data:()=>obj[ref]})
export const getDoc=async ref=>snapshot(ref,read())
export const getDocs=async path=>{
 const x=read(),docs=Object.keys(x).filter(k=>k.startsWith(path+"/")&&!k.slice(path.length+1).includes("/")).map(k=>snapshot(k,x))
 return {docs,empty:!docs.length}
}
export const runTransaction=(_,fn)=>navigator.locks.request(key,async()=>{
 const x=read()
 const r=await fn({get:async ref=>snapshot(ref,x),delete:ref=>delete x[ref],set:(ref,data,opt)=>x[ref]={...(opt?.merge?x[ref]:{}),...data}})
 write(x);return r
})
export const setDoc=(...a)=>runTransaction("",tx=>tx.set(...a)),updateDoc=(ref,data)=>setDoc(ref,data,{merge:true}),addDoc=(ref,data)=>setDoc(doc(ref),data)
if(!localStorage.getItem(key)){
 const x={}
 const hoy=new Date(),periodo=new Date(hoy.getFullYear(),hoy.getMonth()-1,15).toISOString().slice(0,7)
 for(const [i,banco] of ["Bancolombia","Agrario","Davivienda"].entries()){
 const id="demo-"+i,numeroCuenta="90000"+i
 x["cuentas/"+id]={id,item:i+1,banco,numeroCuenta,enlace:"Prueba "+banco+" "+numeroCuenta,tipoRecurso:"Ejemplo",formatoExtracto:["xlsx","docx","txt"][i],saldoInicialPendiente:false,reglasMatching:{toleranciaPesos:1,permitirAgrupacion1aN:true,normalizarDescripcion:true}}
 if(i===2&&typeof window==="undefined")continue
 const ref="cuentas/"+id+"/conciliaciones/"+periodo
 const resumen={version:1,estado:i?"CON_DIFERENCIAS":"CONCILIADA",saldoLibro:500000,saldoExtracto:500000,saldoPendiente:0}
 x[ref]=resumen
 x[ref+"/versiones/inicial"]={...resumen,cuentaId:id,periodo,intereses:0,creadoEn:hoy.toISOString(),creadoPor:"demo",responsable:"Equipo de prueba",cruzados:[],partidasCruzadas:[],crucesManuales:[],pendientesExtracto:[],pendientesLibro:[],partidasConciliatorias:i===2?["CLNB","PLNB","PLNB"].map((tipo,j)=>({tipo,id:"demo-libro-"+j,descripcion:"Ejemplo en libros "+tipo,fecha:new Date(+hoy-139*86400000).toISOString().slice(0,10),valorAbsoluto:[20000,7000,13000][j],matched:false})):i?["CBNL","PBNL"].map(tipo=>({tipo,id:tipo,descripcion:"Ejemplo "+tipo,fecha:new Date(+hoy-140*86400000).toISOString().slice(0,10),valorAbsoluto:20000,matched:false})):[]}
 }
 write(x)
}


export const query=x=>({path:x}),orderBy=x=>x
export const onSnapshot=(ref,opciones,recibir)=>{
 const callback=typeof opciones==="function"?opciones:recibir
 const listener=async()=>{
 if(ref.path){
 const s=await getDocs(ref.path)
 s.docs.reverse()
 callback(s)
 }else callback({...await getDoc(ref),metadata:{hasPendingWrites:false}})
 }
 subs.add(listener);listener()
 return ()=>subs.delete(listener)
}
