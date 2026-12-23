# Cómo probar FeriaApp 1.21.0 beta

La web se sigue publicando sin compilación. Estas dependencias se usan solamente para las pruebas locales. Usá una copia de trabajo con el historial de Git, Node 22 y Java 17 o posterior.

Desde la carpeta `tests`, en bash, ejecutá

```sh
npm install --no-save --package-lock=false --prefix . firebase@10.12.5 @firebase/rules-unit-testing@3.0.4 firebase-tools@13.35.1 playwright-core@1.56.1 jsqr@1.4.0 pngjs@7.0.0
npx playwright-core install chromium
node ferias.mjs
node horas.mjs
node recuperar.mjs
npx firebase emulators:exec --project demo-feria --only auth,firestore "BACKUP_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "INCOME_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "FREE_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "PRINT_TESTS=1 node integracion.cjs && PRINT_TESTS=1 STALL_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "node cobros.cjs && PAY_TESTS=1 node integracion.cjs && CASH_TESTS=1 STALL_TESTS=1 node integracion.cjs"
# Para los PDF del cartel se necesitan pdfinfo y pdftoppm (Poppler).
npx firebase emulators:exec --project demo-feria --only auth,firestore "POSTER_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "NIGHT_TESTS=1 node integracion.cjs && NIGHT_TESTS=1 STALL_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "SALE_TESTS=1 node integracion.cjs && LEGACY=1 SALE_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "FAIR_TESTS=1 node integracion.cjs && LEGACY=1 FAIR_TESTS=1 node integracion.cjs"
npx firebase emulators:exec --project demo-feria --only auth,firestore "node reglas.cjs && node planes.cjs && node puestos.cjs && CASH_TESTS=1 STALL_TESTS=1 node integracion.cjs && PHOTO_TESTS=1 node integracion.cjs && SHOP_TESTS=1 node integracion.cjs && PROMO_TESTS=1 node integracion.cjs && PLAN_TESTS=1 node integracion.cjs && ACCESS_TESTS=1 STALL_TESTS=1 node integracion.cjs && STALL_TESTS=1 node integracion.cjs && SELLER_PHOTOS=1 STALL_TESTS=1 node integracion.cjs && ALLOCATION_TESTS=1 STALL_TESTS=1 node integracion.cjs && node integracion.cjs && LEGACY=1 node integracion.cjs"
```

También se puede indicar la ruta de un Chromium ya instalado mediante `CHROMIUM_PATH`. Los emuladores usan los puertos locales 8790 y 9099. El servidor de prueba usa el 8912. Cada script carga sus reglas en el emulador antes de crear los datos de prueba. Los rechazos de permisos durante las pruebas negativas son esperables. La ejecución completa debe terminar con código 0.

- `BACKUP_TESTS=1` prueba una cuenta en dos dispositivos, la privacidad de las copias, la rotación de fechas, la descarga, las tres opciones de recuperación y el rechazo de datos dañados o desactualizados.
- `cobros.cjs` verifica en el emulador los permisos y la sincronización del cobro con el puesto. `PAY_TESTS=1` cubre comprobantes migrados, ventas rápidas, carritos con filtros, varias correcciones, totales, CSV, dos dispositivos y falta de señal. `CASH_TESTS=1 STALL_TESTS=1` también comprueba el cierre abierto del empleado mientras el titular corrige el pago.
- `POSTER_TESTS=1` prueba una tienda de ejemplo antes y después de publicarla. Decodifica el QR de las imágenes PNG y los PDF A4 y A5, abre el catálogo como comprador y verifica el recuerdo local y la eliminación del logo.
- `NIGHT_TESTS=1` verifica la hora de corte, la última madrugada, las ventas sin conexión, los filtros y el CSV al desactivar el horario. Con `STALL_TESTS=1` compara dos puestos con distinto horario y comprueba el cierre del vendedor antes y después de sincronizar. `ferias.mjs` también cubre días salteados, años bisiestos, cambio de año y orden por hora real.
- `horas.mjs` prueba el cambio de día, la hora argentina del servidor, los datos anteriores y la agrupación por minuto, puesto, vendedor y comprobante. `STALL_TESTS=1` verifica las horas sin señal y al sincronizar, la cantidad por pack y el CSV. `SALE_TESTS=1` comprueba que un carrito de varias líneas conserva una única hora de cobro.
- `ferias.mjs` verifica fechas, centavos, ediciones con un mismo nombre y filtros. `FAIR_TESTS=1` prueba el calendario, los gastos compartidos e individuales, los resultados, la exportación filtrada, el cambio de lugar y la persistencia. Con el esquema 2 también prueba una venta sin señal y la sincronización posterior. `GUIDE_SHOTS=1` genera las capturas locales de la guía en `/tmp`.
- `eliminacion.cjs` comprueba las solicitudes de eliminación de cuenta: solo el titular las crea y cancela, solo el admin las lee en lista y las marca como procesadas. Se ejecuta con `node eliminacion.cjs` dentro de `emulators:exec`, igual que `reglas.cjs`.
- `reglas.cjs` comprueba propiedad, aislamiento, tope de productos, respaldo inmutable, suscripción y escrituras atómicas.
- `planes.cjs` comprueba los cupos por plan, las cuentas sin plan, los permisos de administración y la continuidad de las ventas tras una reducción de cupo.
- `puestos.cjs` prueba los permisos por identidad, verificación de correo, plan y estado del puesto. Rechaza cambios de precio, cantidad inválida, suplantación, edición de comprobantes y acceso al inventario privado.
- `ACCESS_TESTS=1 STALL_TESTS=1 node integracion.cjs` verifica el ingreso de vendedores sin iniciar una prueba, el alta explícita, la privacidad del WhatsApp y la edición del número en ambas pantallas.
- `CASH_TESTS=1 STALL_TESTS=1 node integracion.cjs` verifica el cierre del vendedor en dos dispositivos, cuatro medios de pago, fechas, cantidades, packs, aislamiento por puesto y vendedor, importes sin señal, reconexión, procesamiento del titular y revocación del acceso. `node puestos.cjs` comprueba los permisos de consulta con y sin filtros.
- `SELLER_PHOTOS=1 STALL_TESTS=1 node integracion.cjs` verifica los botones de categoría con una y varias secciones, el aviso sin fotos, la actualización del puesto abierto al publicar la tienda, las miniaturas privadas de cada vendedor, la ampliación sin cobro, los filtros, el retiro y el acceso sin señal. El servicio de imágenes se simula con un archivo local.
- `ALLOCATION_TESTS=1 STALL_TESTS=1 node integracion.cjs` prueba el reparto por producto y variante entre dos puestos, los packs, los límites, el saldo libre para venta directa y tienda, la privacidad, la devolución y los faltantes sin conexión.
- `STALL_TESTS=1 node integracion.cjs` abre el comercio y dos puestos en perfiles independientes. Verifica el registro con correo simulado, la selección de productos, packs, variantes, productos sin stock, la doble venta de la última unidad sin conexión, el regreso del dueño, un cambio de precio y la pausa de un puesto. Comprueba que solo el dueño vea el stock general por puesto, con filtros, variantes, reposición y faltantes compartidos al sincronizar. Con `GUIDE_SHOTS=1` también captura las pantallas de ayuda en `/tmp`.
- `PRINT_TESTS=1 node integracion.cjs` verifica costos por filtro y por producto, reposición con y sin gasto, historial y CSV, pausa, otro dispositivo y venta sin conexión. `PRINT_TESTS=1 STALL_TESTS=1 node integracion.cjs` comprueba el conteo y el costo privado con dos puestos, packs y variantes.
- `DIRECT_TESTS=1 node integracion.cjs` comprueba galería, cámara, compresión, acceso desde otro equipo, publicación, corte de señal y reemplazo sin Drive. Ejecuta el Worker local con R2 en memoria en el puerto 8913 y los emuladores de Firebase. Se probó con Playwright 1.56.1 en Chromium y WebKit. Para WebKit instalá su navegador con `npx playwright-core install webkit` y usá `WK_PATH=playwright-core DIRECT_TESTS=1 node integracion.cjs`.
- `PHOTO_TESTS=1 node integracion.cjs` comprueba las categorías de la tienda, la selección filtrada, el permiso para publicar fotos, el reintento de carga y el carrito. Las imágenes se simulan sin acceder a Drive ni al servicio de fotos.
- `SHOP_TESTS=1 node integracion.cjs` comprueba que Administración abra la tienda pública del cliente en otra pestaña y conserve la búsqueda. También verifica las cuentas sin tienda, los borradores, el bloqueo, el vencimiento y la despublicación al actualizar.
- `PROMO_TESTS=1 node integracion.cjs` prueba la invitación, los seis mensajes de contratación, el primer pago, la prueba intacta, la acumulación de bonificaciones, la renovación y el rechazo de códigos inválidos, autorreferidos o confirmaciones duplicadas desde otra pestaña.
- `PLAN_TESTS=1 node integracion.cjs` abre los paneles de administrador y comercio por separado. Prueba asignación, cancelación, filtros, cambios de cupo en vivo con un borrador abierto, edición, venta, reinicio sin internet y renovación.
- `integracion.cjs` reemplaza Firebase por el proyecto local de demostración, sirve el SDK desde npm y usa Chromium con dos perfiles independientes. Verifica el registro, catálogo, carrito, edición de stock, gastos, papelera y migración de un historial de más de 300 filas.
- En Ayuda se verifican el acceso desde la app, el buscador, la ampliación de capturas, la navegación hacia atrás y la lectura sin conexión de una guía ya consultada.
- `SALE_TESTS=1` comprueba que las categorías se distribuyan en filas en ambos modos, de 320 a 1152 px de ancho. Prueba filtros combinados, variantes, packs, cantidades, stock reservado en el carrito y un único cobro con tarjeta. En Productos verifica los botones por categoría, el buscador, los detalles y que la edición mantenga los filtros sin generar una venta. Con `GUIDE_SHOTS=1` genera las capturas de venta rápida y carrito en `/tmp`.
- En venta rápida se comprueban el medio de pago, la cantidad, los filtros, el doble toque y las ventas con y sin control de stock. La venta completa incluye un carrito mixto con embalaje.
- Con ambos equipos sin señal, cada uno vende la última unidad de un producto simple y de una variante, vuelve a abrir desde el enlace de inicio y sincroniza. Se comprueban los faltantes privados, el stock público, la repetición de un comprobante y la suspensión de la cuenta. La prueba incluye packs, varias líneas por venta y límites de tamaño.
- `LEGACY=1` abre una cuenta de prueba existente con las reglas anteriores a 1.7 y conserva el formato original. Para trabajar sin el historial de Git se pueden especificar `LEGACY_RULES` y `PRE_PLAN_RULES` con copias de las reglas de 7d315e3 y 690ca58 respectivamente.
- `FREE_TESTS=1` verifica el alta en Gratis, la permanencia tras 400 días, el cupo de diez productos, el acceso sin conexión y el cambio a Básico desde administración. `PROMO_TESTS=1` verifica los días a favor y la primera contratación.

Estas pruebas usan datos ficticios. No verifican la configuración de las claves, el envío de correo real, los permisos de Google Drive ni el Worker publicado.

### Archivo de cuentas y bajas

Con Node 22 o posterior, en la carpeta de pruebas, ejecutá

```sh
npx firebase emulators:exec --project demo-feria --only auth,firestore "node archivo.cjs && node bajas.mjs && ARCHIVE_TESTS=1 node integracion.cjs"
```

- `archivo.cjs` valida el acceso a la lista privada y el bloqueo durante una baja.
- `bajas.mjs` ejecuta el Worker con Firestore local, Auth y R2 simulados. Verifica el plazo, los puestos de otros comercios, los cambios entre revisión y confirmación, los cortes de conexión y el aislamiento entre cuentas. Para los vendedores con un comercio vacío comprueba la conservación de su acceso al puesto, la interrupción de la baja, los cambios de asignación y el alta voluntaria posterior.
- `archivo-ui.cjs` usa la pantalla de administración con cuentas de prueba. Cubre filtros, recarga, cancelación, correo incorrecto y confirmación final.

La configuración del servicio independiente está en [BAJAS.md](../BAJAS.md).
