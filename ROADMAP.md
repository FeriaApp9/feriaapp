# FeriaApp — hoja de ruta

## Copias privadas en 1.21.0 beta

- El titular ve hasta siete fechas de uso, una copia manual y el estado previo a restaurar. En el primer acceso con datos y conexión de cada día se toma una copia del comercio sincronizado. Se puede crear otra al cerrar la jornada. Los JSON se pueden descargar por separado.
- La vista previa compara cada ficha por identificador y agrega solo ventas y gastos faltantes. El stock se conserva salvo elección explícita. Las reservas de puestos se validan y se respetan las ventas posteriores. El modo Todo incluye nombre, feria y horario. La publicación de la tienda, las imágenes y los accesos se gestionan aparte.
- Publicar primero las reglas. En la colección privada de migración, el índice y el contenido comprimido se guardan juntos. Cada versión admite ocho partes de 750.000 bytes, con hasta 64 MB de datos sin comprimir. Los catálogos grandes se recuperan en lotes de hasta 300 registros, comprobando la revisión en cada paso. La baja definitiva del comercio ya incluye esta colección.

## Ingresos mensuales en Administración

- Al registrar un pago o una renovación, revisá el importe sugerido y corregilo si cobraste otro valor. El cobro y el vencimiento se guardan juntos. El historial privado conserva el identificador del comercio, el plan, los días, el concepto, el importe en centavos y las fechas. Cada cobro es definitivo.
- El panel agrupa los pagos por mes de registro en Argentina y permite descargar el detalle en CSV. El total excluye las ventas de los comercios, las bonificaciones, el plan Gratis y los pagos antiguos que carecen de importe. Las renovaciones posibles del mes se estiman al precio actual y se muestran aparte.
- Publicar las reglas de Firestore junto con la actualización de Administración. Las pestañas abiertas con una versión anterior deben recargarse antes de registrar un pago.

## Plan Gratis en 1.20.0 beta

- Las altas de comercios empiezan en Gratis, sin vencimiento. Incluye el catálogo y la tienda con hasta 10 productos. La papelera ocupa cupo y las variantes se agrupan en una sola ficha. Los comercios migrados de una prueba sin plan conservan su cupo anterior hasta la fecha original mediante un campo protegido `trialUntil`. Luego pueden editar y vender el catálogo existente. El cupo de 10 rige para las altas. Se mantienen las condiciones de los tres planes pagos.
- En Administración, **Pasar a plan pago** suma el período desde el cobro y aplica los días pendientes de recomendaciones. Gratis acumula esos días hasta la contratación. Un alta gratuita nunca genera una comisión ni consume la promoción de bienvenida. El paso manual a Gratis requiere hasta diez productos y que no haya un abono vigente.
- Para activar, actualizar los servicios de fotos y bajas, coordinar la publicación de las reglas y la web, y ajustar el texto privado de bienvenida. Las reglas requieren el plan Gratis al registrar comercios nuevos. Los clientes que sigan abiertos en una versión anterior deberán actualizarse para registrar un comercio.

## Costo de imprimibles en 1.19.0 beta

- En **Imprimibles → Productos y costos** se puede definir un valor por producto o aplicarlo a los marcados visibles. La ficha del producto permite editar el mismo importe. Arranca en cero y se pausa junto al conteo.
- En las ventas nuevas, `cost` incluye el costo por unidad física multiplicado por las unidades de la presentación. `printUnitCost` conserva el desglose en centavos para el historial. El titular valora los puestos al recibir las ventas, sin enviar costos al vendedor ni al catálogo público.
- **+ Sumar** permite registrar un gasto opcional en la misma operación. **Ya imprimí** solo descuenta pendientes. La lista y el CSV estiman la reposición a precios actuales. El historial mantiene los importes registrados.

## Corrección de cobros en 1.18.0 beta

- Desde **Historial → Ventas registradas**, el titular puede filtrar por medio de pago, corregir una venta sincronizada y revisar el medio original y cada corrección con la hora del servidor. El cambio afecta al comprobante completo. Los filtros del detalle y del CSV conservan los totales generales.
- Las ventas y sus posiciones originales se mantienen intactas. Se guardan los cambios junto a cada línea en una transacción. Para los puestos, se actualiza en la misma operación el medio que lee el cierre del vendedor. La copia de confianza recupera las correcciones posteriores a su revisión al sincronizar.
- Publicar primero las reglas de Firestore que validan las correcciones del titular. La actualización de la web por sí sola no habilita la escritura.

## Logo y cartel QR en 1.17.0 beta

- Desde **Mi tienda online**, el titular de una tienda publicada puede preparar el cartel con el nombre del comercio y un logo opcional. El QR usa el mismo enlace que **Abrir tienda**. Para conservar los carteles impresos ante un cambio de dominio, hay que mantener la dirección anterior o redirigirla conservando el parámetro `local`.
- El navegador genera un PDF A5 o A4 con el QR vectorial, una imagen PNG del cartel o el código suelto. La biblioteca qrcode-generator 2.0.4 se sirve con la aplicación. La imagen del logo se procesa en el dispositivo y solo se conserva en ese navegador si el titular lo elige.

## Imprimibles en 1.16.0 beta

- El titular puede elegir productos, de a uno o por filtro. Un aviso en Inicio resume los pendientes de todas las ferias. Cada unidad vendida desde la activación cuenta una vez, con o sin control de stock. Los packs se cuentan por unidades y las variantes se agrupan en el producto.
- Sumar incorpora reposiciones manuales. Ya imprimí descuenta una parte, todo un producto o el conjunto visible tras confirmar. Al pausar se conserva el saldo. Los ajustes requieren conexión y no cambian inventario, costos ni ventas.
- La ficha privada guarda el saldo y la posición del historial al hacer el ajuste. El conteo incorpora las ventas que ingresan después de esa posición, incluidas las que se reciben de puestos y otros dispositivos. Se reutilizan las reglas y la sincronización existentes.

## Fotos desde el dispositivo en 1.15.0 beta

- Al crear o editar un producto, **Elegir foto** abre la galería o los archivos. **Sacar foto** permite usar la cámara del celular. Se conserva el selector de Google Drive. El dispositivo prepara una copia de hasta 800 px de lado mayor y 150 KB en WebP o JPEG.
- El servicio de imágenes 2.4 debe estar activo antes de publicar la web. La carga directa guarda una reserva en el producto, sube la copia a R2 y confirma la versión privada al guardar el vínculo. Se alternan dos objetos por producto para conservar la imagen vigente si falla la carga. Las copias anteriores de Drive mantienen su ruta.
- **Reintentar subida** usa la copia en memoria mientras la sesión y la página sigan abiertas. Si se cierra la página, hay que volver a elegir la foto. La tienda muestra únicamente la versión autorizada por el titular. Las miniaturas privadas de un puesto se vuelven a compartir desde **Puestos**.

## Invitaciones a puestos en 1.14.0 beta

- Al crear un puesto o reemplazar el correo del vendedor, el titular solicita una invitación con el enlace directo del puesto. Si cambia el correo en pausa, se solicita al reactivar. Editar el catálogo, los precios, las fotos, el horario o el stock conserva la fecha del último pedido. Los puestos anteriores siguen funcionando con **Copiar enlace**.
- El enlace abre el acceso de vendedor. Se requiere el correo autorizado y verificado. El titular nunca comparte su clave. El registro del vendedor sigue separado del alta de un comercio.
- Antes de publicar la web, actualizar las reglas de Firestore y habilitar el índice ascendente del grupo de colecciones `stalls` para `inviteAt`. El campo se omite en clientes anteriores, vale `null` en una reasignación pendiente de reactivación y recibe la hora del servidor cuando corresponde invitar.
- El proyecto privado de correo revisa las nuevas asignaciones cada cinco minutos, comprueba el acceso vigente y usa el mismo cupo diario que las bienvenidas. Si el empleado no recibe el mensaje, comprobar su dirección, revisar spam y compartir el enlace por privado.

## Jornada nocturna en 1.13.0 beta

- El titular puede activar una hora de corte por feria con fechas y por puesto. La hora sugerida es 04:00 y se puede elegir entre 00:01 y 11:59. Por defecto se mantiene la medianoche.
- Cada comprobante conserva su jornada en `date`. Cuando el día real es diferente, se guarda en `calendarDate`. El cálculo se hace al cobrar. Las fechas del calendario siguen indicando el comienzo de cada jornada y el identificador de la feria se mantiene. Los puestos siguen siendo independientes de la feria del titular.
- Inicio, gastos, filtros de Historial, resumen por día y cierre del vendedor usan la jornada. El orden de ventas, el control por minuto y la primera columna del CSV usan la fecha real. El CSV agrega la columna Jornada al final.
- Publicar las reglas antes de actualizar la web. Sincronizar y volver a abrir la aplicación en todos los dispositivos antes de configurar los horarios. Al cambiar el horario, verificar que los equipos de los vendedores hayan recibido el ajuste antes de vender sin señal. Las versiones anteriores desconocen el horario nocturno.

## Botones de venta en 1.11.1 beta

- Venta rápida y Venta completa comparten los botones de pago y cantidad, el buscador y los filtros de categorías. Los botones se acomodan en filas al agregar categorías o cambiar el ancho de pantalla.
- En Venta rápida, tocar un producto simple registra la venta. En Venta completa, el toque abre el detalle. El carrito descuenta las cantidades elegidas de la disponibilidad en pantalla hasta que se quite el artículo o se confirme el cobro.
- Se actualizan la interfaz, la ayuda y la caché de la aplicación. Se conservan el formato de los comprobantes y los permisos.

## Promo bienvenida y recomendaciones en 1.11.0 beta

- El Básico ofrece dos períodos de 30 días por $30.000 ARS en total en la primera contratación de FeriaApp. La prueba de 30 días se conserva. El resto de los contratos y todas las renovaciones siguen siendo de 30 días.
- En Configuración, el titular comparte su código o el enlace. El código se deriva de su UID mediante SHA-256 y se abrevia a 10 caracteres en base 32. El código identifica una recomendación y no otorga permisos. En la página de planes, el cliente puede ingresarlo, cambiarlo o quitarlo antes de mandar su solicitud por WhatsApp o correo.
- En Administración, una vez recibido el pago, abrir la ficha del cliente nuevo y registrar el primer pago. Si aún no hay plan, elegirlo. Pegar el código que llegó en el mensaje y comprobar el comercio que se muestra antes de aceptar. Si el plan asignado es incorrecto, corregirlo primero con **Cambiar plan**.
- El panel toma como primer pago la ausencia de `lastPaymentAt`. Si una cuenta tiene `paidUntil` sin fecha de pago, distinguir las bonificaciones de los pagos anteriores cargados a mano. Si ya pagó, marcar la casilla de renovación. Los códigos propios, desconocidos o ambiguos se rechazan.
- La confirmación registra el pago y añade 15 días al vencimiento del recomendador, o desde hoy si ya venció, en una sola transacción. El plan, el bloqueo y la última fecha de pago del recomendador se mantienen. La misma cuenta puede recibir varias bonificaciones por clientes distintos. La relación entre cuentas no se guarda en Firestore, se conserva en el mensaje de solicitud.
- No se cambian los permisos ni los datos históricos. Cerrar las pestañas viejas del panel antes de registrar pagos. No hay cobros automáticos.

## Ferias de varios días en 1.10.0 beta

- La feria elegida sigue en `state.event`. Su etiqueta combina el nombre y los días seleccionados, sin hora, ordenados y sin repetidos. El nombre y las fechas identifican una edición. Los lugares sin fechas y los movimientos existentes conservan su valor. La lista se arma con el lugar seleccionado y los que tienen movimientos. Elegir otro lugar antes de registrar el primer movimiento reemplaza la selección anterior.
- Las ventas del titular usan la fecha local del cobro, también cuando se sincronizan más tarde. Fuera de las jornadas seleccionadas se registran en General. Los comprobantes de empleados siguen identificados por puesto.
- Un gasto repartido se guarda una sola vez con su monto en centavos, la primera fecha y `allocationDates`. Inicio e Historial calculan la porción de cada día antes de aplicar filtros. Los gastos anteriores y los individuales cuentan íntegros en su fecha. Las dos exportaciones se limitan a la selección.
- Publicar los archivos web y el service worker juntos. No requiere modificar las reglas, el Worker de imágenes ni el APK. Sincronizar y cerrar todas las pestañas anteriores antes de volver a abrir la aplicación. Los clientes anteriores no calculan el reparto.

## Android · primera beta instalable

El [proyecto de Android](_android/README.md) abre el sistema publicado con el navegador del teléfono. Antes de ampliar la distribución, probar en teléfonos reales el acceso, las fotos de Drive y la sincronización sin señal con un comercio de prueba. Falta verificar la asociación en la raíz de GitHub Pages. La publicación en Google Play queda para otra etapa.

## Puestos y empleados en 1.9.0 beta

1. Publicar la web y comprobar [las pruebas con emuladores](tests/README.md). Comparar las reglas de Firebase con la versión anterior y conservar cualquier cambio local antes de publicar `firestore.rules` por separado. No hace falta modificar el Worker. Los puestos requieren esquema 2, suscripción activa y plan Emprendedor o Profesional asignado por administración.
2. Crear cada puesto desde la cuenta del titular. El documento `businesses/{uid}/stalls/{id}` contiene la asignación por correo, la selección y los precios. El vendedor ingresa en `puesto.html` con su propia cuenta y correo verificado. El enlace por sí solo no concede acceso. El titular puede pausar el puesto o cambiar el correo. Elegir todo el catálogo incluye futuras altas. Seleccionar una categoría marca los productos actuales.
3. El vendedor solo puede crear comprobantes con precios y presentaciones validados en `staffOrders`. Los envíos usan un ID único y permanecen en el navegador hasta la confirmación. La opción sin conexión habilita el catálogo local por 24 horas. Una pausa impide nuevos envíos al servidor. Sincronizar antes de cambiar precios, empleados o planes. Si se rechaza un envío, revisar juntos los pendientes antes de resolverlos manualmente.
4. La app del titular conectada procesa los comprobantes en transacciones que registran la venta, descuentan unidades del inventario general y actualizan la tienda cuando corresponde. Si está cerrada, se procesan al volver a abrirla. El costo se calcula con los datos privados disponibles al procesar el comprobante. Los productos sin control de stock conservan su cantidad. Las ventas que superan las existencias se registran y el faltante se muestra en Inicio.
5. Para probar, usar un comercio de prueba y dos correos de vendedores. Abrir los enlaces en dispositivos o perfiles separados. Comprobar en Historial el puesto y el vendedor, comprobar el stock y pausar un acceso. Evitar compartir un perfil en el que haya quedado abierta la cuenta del titular.

## Planes comerciales en 1.8.0 beta

- Básico, $30.000 por mes, hasta 100 productos. Emprendedor, $50.000, hasta 200. Profesional, $80.000, hasta 1.000 por el límite técnico actual. La tienda pública muestra hasta 500 productos seleccionados.
- El correo de contratación sigue siendo una solicitud. Desde Administración, filtrar por comercio y elegir **Asignar plan** o **Cambiar plan**. Solo un administrador habilitado puede guardar el campo `plan` de la suscripción. Los valores aceptados son `basico`, `emprendedor` y `profesional`.
- La asignación determina el cupo y, desde la versión 1.9, el acceso a puestos. Para registrar el pago y sumar 30 días, usar **Renovar 30 días** por separado. Las bonificaciones y los bloqueos respetan el plan elegido.
- Mientras no haya plan asignado se conserva la capacidad anterior de 1.000 productos, también durante la prueba de 30 días. Las variantes comparten el lugar del producto. La papelera cuenta para el cupo. Una reducción de cupo conserva productos, ventas y gastos y permite vender, editar y restaurar. Se bloquean las altas si se alcanzó o superó el cupo.
- Publicar primero los archivos web. Comparar las reglas de producción con `firestore.rules` antes de publicarlas por separado en Firebase. Hasta entonces la asignación se rechaza y la app sigue funcionando con las reglas anteriores. No se requiere una migración adicional para los planes. Mantener sincronizados los cupos de `planes.js`, `firestore.rules` y `presentacion.html`.
- Para Profesional queda por definir el diferencial adicional y confirmar el cupo comercial definitivo.

## Activación de la versión 1.7 beta

1. Publicar la web primero y verificar el acceso desde el enlace habitual. Con las reglas anteriores sigue funcionando el formato original. Para próximas versiones de la web, cambiar también la versión de la caché en `sw.js`.
2. Comparar las reglas activas de Firestore con `firestore.rules` y conservar cualquier cambio independiente. Verificar la [prueba local](tests/README.md) antes de activar las reglas nuevas. GitHub Pages y Firebase se publican por separado.
3. Al publicar las reglas se habilita la migración al abrir cada cuenta activa. La aplicación copia productos, ventas y gastos por lotes. La operación final conserva el original en `businesses/{uid}/migration/v1` y cambia el esquema a 2. Una interrupción previa deja vigente el documento original. Si dos equipos coinciden se vuelve a consultar la revisión. Las pestañas con la versión vieja deben recargarse.
4. En un dispositivo propio, activar **Configuración → Ventas sin conexión** antes de salir. La opción se habilita al completar la migración. Las ventas pendientes se guardan por cuenta en el navegador. Abrir la app al recuperar señal y esperar la sincronización antes de borrar datos del navegador. Los demás cambios requieren internet.
5. Si dos equipos de la misma cuenta venden sin conexión la última unidad, Inicio muestra el faltante. Ajustar la cantidad física desde Stock. La tienda nunca publica cantidades negativas.

Después de la primera migración, conservar el cliente y las reglas compatibles con el esquema 2. El respaldo original sirve para comparar y recuperar el estado previo, y carece de los movimientos posteriores. El tope técnico de 1.000 productos incluye la papelera y permite conservar y editar cuentas existentes que superen esa cantidad.

## Prioridades
- 1.4 beta: comprobar publicación pública y recuperación de fotos antiguas. Usuario confirmó funcionamiento de la nueva carga privada.
- Mantener infraestructura y cuotas actuales por ahora. Limpieza de copias huérfanas y monitoreo de consumo pendientes; antes de reemplazar fotos públicas, asegurar aislamiento entre versiones y autorización explícita.
- Variantes de productos; logos y QR; gestión de pedidos; usuarios y permisos; planes y cobros.
- Completar información legal y verificar requisitos de producción antes de comercialización.
