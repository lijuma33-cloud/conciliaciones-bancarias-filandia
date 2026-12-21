# Publicación de la actualización local

El proyecto de trabajo es la carpeta interior conciliacion-bancaria. El archivo Vista-local.html de la carpeta superior funciona con datos ficticios y no se publica. La compilación de Hosting está en dist.

## Antes de publicar

- Comprueba que la copia de seguridad incluya los registros de Firestore. Copiar el código no copia los datos en línea.
- Los 21 casos automáticos usan movimientos ficticios y un adaptador local. Falta probar las reglas en Firestore o en su emulador, con un administrador y un auxiliar. En este equipo se detectó Java 11 y el emulador instalado requiere Java 21.
- Revisa si quieres conservar el autorregistro actual. Como en la versión anterior, quien se registra queda activo como auxiliar y accede a todas las cuentas. Los borradores se separan por usuario. Las gestiones están disponibles para los usuarios activos.
- Coordina el cambio para que el equipo guarde su trabajo y recargue la página después de publicar. Las reglas nuevas requieren que la versión y su resumen se guarden juntos.

## Comandos para PowerShell

La versión ya está compilada. Desde la carpeta del proyecto puedes repetir las pruebas y compilar si haces más cambios.

```powershell
Set-Location -LiteralPath 'C:\Users\lijum\Downloads\conciliacion-bancaria\conciliacion-bancaria'
npm.cmd test
npm.cmd run build
```

Cuando decidas publicar, ejecuta en esa misma carpeta

```powershell
firebase.cmd deploy --only "hosting,firestore:rules" --project conciliaciones-bancarias-159ae
```

No se necesita volver a importar el histórico ni correr las migraciones. No subas la carpeta completa, credenciales administrativas ni archivos de seguimiento. El comando publica la aplicación de dist y firestore.rules. Comprueba en el resultado que terminaron ambas operaciones.

## Verificación

1. Compara una cuenta y un período anterior con tu respaldo. Revisa el saldo, las partidas, la versión y la impresión.
2. En un entorno de prueba comprueba que un auxiliar pueda cargar un lote, recuperar su borrador y enviar a revisión. Comprueba que otro usuario no pueda leer el borrador personal.
3. Revisa que solo el administrador apruebe, cierre y reabra con motivo. Aprobar marca la conciliación como verificada. Devolver o reabrir quita la verificación.
4. Verifica que la papelera permita recuperar la cuenta o el período con todas sus versiones.
5. Prueba una edición simultánea. El segundo guardado debe advertir del conflicto.

## Si se necesita volver atrás

Conserva la copia del código y de las reglas previas. Evita mezclar la interfaz antigua con las reglas nuevas. La versión anterior no interpreta los archivos de papelera ni los cierres. Si ya hubo operaciones nuevas, revisa los registros afectados y detén las ediciones antes de revertir. No reemplaces los datos en línea con una copia anterior sin conciliar los cambios posteriores.
