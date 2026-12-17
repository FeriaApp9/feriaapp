# Archivo y baja de cuentas

## Desde el administrador

**Bloquear** suspende el acceso del comercio. **Archivar** lo quita de la vista habitual y conserva su suscripción y sus datos. Para recuperarlo, elegí **Archivados** y tocá **Restaurar**. Ambas funciones están disponibles con las reglas de Firestore del repositorio.

**Sin configurar** muestra cuentas que conservaron el nombre predeterminado o en blanco y que no registran pagos ni bonificaciones. El filtro orienta la búsqueda. La revisión de los datos la hace el servicio de bajas.

**Revisar baja** consulta una sola cuenta. El servicio comprueba la identidad, los pagos, el comercio, los productos, los movimientos, la tienda, los puestos y las copias de fotos. Una cuenta sin actividad puede darse de baja antes de vencer. Ante actividad registrada, se esperan seis meses calendario desde el vencimiento de la prueba o del período abonado, en horario argentino. El bloqueo y el archivo no adelantan el plazo. Se protegen las cuentas de administración y los correos asignados como vendedores en otros comercios, incluso en puestos pausados.

### Cuando el titular también trabaja como vendedor

Si el correo está asignado a un puesto ajeno y el comercio propio se creó por error, buscá el comercio en **Sin archivar** o **Archivados** y elegí **Revisar baja**. Para un alta vacía sin actividad, ingresá el correo y confirmá **Eliminar solo el comercio**. Si el botón dice **Eliminar definitivamente**, cancelá y revisá la asignación antes de continuar.

La baja del comercio quita la suscripción, el registro de archivo y el borrador vacío que haya quedado. Conserva el usuario, la contraseña, las asignaciones, las ventas de los puestos y cualquier solicitud de eliminación de la cuenta. El vendedor puede seguir usando el enlace del titular. Para crear otro comercio deberá confirmarlo expresamente. Los comercios con actividad y un correo vinculado a otro puesto quedan protegidos.

### Confirmación

Para ejecutar la baja hay que ingresar el correo exacto y pulsar **Eliminar definitivamente**. El comprobante caduca a los cinco minutos. No hay vencimientos con borrado automático ni bajas masivas. Las solicitudes iniciadas por los titulares conservan el circuito de atención existente y su propio plazo.

## Configuración del servicio de bajas

1. Publicar las reglas de `firestore.rules` en el proyecto de FeriaApp y verificar el administrador habilitado en `admins/{uid}`.
2. Usar una cuenta de servicio exclusiva de ese proyecto con un rol personalizado limitado a `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update`, `datastore.entities.delete`, `firebaseauth.users.get` y `firebaseauth.users.delete`. Requiere aprobación del titular. Estos permisos permiten operar sobre datos y cuentas de producción. Restringir el acceso de edición del Worker.
3. Instalar `worker-cuentas.mjs` como módulo en un Worker independiente llamado `feriaapp-cuentas`, bajo el subdominio de FeriaApp. Mantener el Worker de imágenes separado. Asociar el mismo bucket R2 de fotos bajo el nombre `FOTOS` y guardar el JSON de la cuenta de servicio únicamente como secreto cifrado `FIREBASE_SERVICE_ACCOUNT`. Excluirlo del código, los registros, el repositorio, los mensajes y las variables públicas.
4. Verificar desde el panel que `/estado` responda y que **Revisar baja** muestre el resultado. Cancelar sin enviar la confirmación. Para ensayar una eliminación completa usar el emulador y los datos ficticios de [tests](tests/README.md).

## Recuperación

Si una operación confirmada se interrumpe, actualizar la lista y revisar **Bajas en curso**. La suscripción permanece bloqueada hasta terminar. Usar **Retomar baja** y volver a confirmar el correo. Los lotes se procesan solo por pedido del administrador. Verificar la identidad si hubo cambios de usuario o de asignación de puesto. Evitar quitar un bloqueo a mano cuando ya se borraron datos.

En la baja definitiva de una cuenta sin puestos ajenos, el servicio elimina la cuenta de acceso, la suscripción, el archivo, la solicitud, la tienda, el comercio y sus subcolecciones de FeriaApp, y las copias bajo el prefijo del UID en R2. Conserva una marca técnica por UID sin correo para impedir que una sesión anterior recree la cuenta. Los originales de Drive y las copias locales quedan fuera del alcance del servicio.

### Creación guiada de la cuenta técnica desde Google Cloud Shell

En la terminal de [Google Cloud Shell](https://shell.cloud.google.com/?show=terminal) del titular del proyecto, se puede ejecutar el archivo [configurar-bajas.sh](configurar-bajas.sh) con Bash. Revisá el código primero. Si tenés la carpeta del repositorio abierta en esa terminal, ejecutá `bash configurar-bajas.sh`.

El asistente pide escribir **FERIA**. Comprueba el proyecto y las asignaciones de permisos. Se detiene si encuentra una clave previa o si los permisos directos de la cuenta no coinciden. Al finalizar, ofrece descargar la credencial privada a tu dispositivo. Si la descarga se interrumpe, repetí la instrucción de descarga que muestra la terminal. Nunca compartas ese archivo ni su contenido por chat.

En Cloudflare abrí **Workers & Pages → feriaapp-cuentas → Settings → Variables and Secrets → Add**. Elegí el tipo **Secret**. Usá el nombre `FIREBASE_SERVICE_ACCOUNT` y pegá el contenido completo del JSON en el valor. Verificá el tipo antes de pulsar **Deploy**. Al terminar, escribí **GUARDADO** en la terminal para retirar la copia de la clave de Cloud Shell y eliminá el archivo descargado del equipo. Probá **Revisar baja** y cancelá antes de confirmar. Si se expone la clave por error, revocala en Google y reemplazala antes de reanudar el servicio.

## Actividad de usuarios

Desde Administración, filtrá por último acceso u ordená por acceso/registro. En cada ficha pulsá **Ver actividad** para consultar los datos actuales. Esta consulta es independiente de Revisar baja y nunca escribe ni elimina datos. Solo los administradores habilitados pueden usarla. El Worker 1.2.0 expone POST /actividad, con el mismo control de identidad y la cuenta técnica existente. No requiere reglas nuevas de Firestore, permisos IAM adicionales ni cambiar el secreto o el bucket. Actualizá el código del Worker desde `worker-cuentas.mjs` y mantené sus vinculaciones existentes.

Se cuentan productos no enviados a papelera, productos con foto asociada, comprobantes de venta (una venta por ticket, una por registro antiguo sin ticket), etiquetas de ferias/eventos distintos en ventas o gastos (sin General ni ventas asociadas a puestos), puestos y correos de vendedor distintos asignados (incluye los pausados). El último inicio de sesión usa Authentication; el último acceso registrado usa subscriptions.lastSeenAt. No se incluye actividad que aún no sincronizó. Los conteos son bajo demanda y no guardan una copia adicional de los datos. Si el historial excede 4000 documentos por colección o es incompleto, se muestra — para el indicador correspondiente; nunca se presenta una cifra truncada como total.

Prueba sin conexión a producción: `node tests/actividad.mjs`.
