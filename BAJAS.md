# Archivo y baja de cuentas

## Desde el administrador

**Bloquear** suspende el acceso del comercio. **Archivar** lo quita de la vista habitual y conserva su suscripción y sus datos. Para recuperarlo, elegí **Archivados** y tocá **Restaurar**. Ambas funciones están disponibles con las reglas de Firestore del repositorio.

**Sin configurar** muestra cuentas que conservaron el nombre predeterminado o en blanco y que no registran pagos ni bonificaciones. El filtro orienta la búsqueda. La revisión de los datos la hace el servicio de bajas.

**Revisar baja** consulta una sola cuenta. El servicio comprueba la identidad, los pagos, el comercio, los productos, los movimientos, la tienda, los puestos y las copias de fotos. Una cuenta sin actividad puede darse de baja antes de vencer. Ante actividad registrada, se esperan seis meses calendario desde el vencimiento de la prueba o del período abonado, en horario argentino. El bloqueo y el archivo no adelantan el plazo. Se protegen las cuentas de administración y los correos asignados como vendedores en otros comercios, incluso en puestos pausados.

Para ejecutar la baja hay que ingresar el correo exacto y pulsar **Eliminar definitivamente**. El comprobante caduca a los cinco minutos. No hay vencimientos con borrado automático ni bajas masivas. Las solicitudes iniciadas por los titulares conservan el circuito de atención existente y su propio plazo.

## Configuración del servicio de bajas

1. Publicar las reglas de `firestore.rules` en el proyecto de FeriaApp y verificar el administrador habilitado en `admins/{uid}`.
2. Usar una cuenta de servicio exclusiva de ese proyecto con un rol personalizado limitado a `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update`, `datastore.entities.delete`, `firebaseauth.users.get` y `firebaseauth.users.delete`. Requiere aprobación del titular. Estos permisos permiten operar sobre datos y cuentas de producción. Restringir el acceso de edición del Worker.
3. Instalar `worker-cuentas.mjs` como módulo en un Worker independiente llamado `feriaapp-cuentas`, bajo el subdominio de FeriaApp. Mantener el Worker de imágenes separado. Asociar el mismo bucket R2 de fotos bajo el nombre `FOTOS` y guardar el JSON de la cuenta de servicio únicamente como secreto cifrado `FIREBASE_SERVICE_ACCOUNT`. Excluirlo del código, los registros, el repositorio, los mensajes y las variables públicas.
4. Verificar desde el panel que `/estado` responda y que **Revisar baja** muestre el resultado. Cancelar sin enviar la confirmación. Para ensayar una eliminación completa usar el emulador y los datos ficticios de [tests](tests/README.md).

## Recuperación

Si una operación confirmada se interrumpe, actualizar la lista y revisar **Bajas en curso**. La suscripción permanece bloqueada hasta terminar. Usar **Retomar baja** y volver a confirmar el correo. Los lotes se procesan solo por pedido del administrador. Verificar la identidad si hubo cambios de usuario o de asignación de puesto. Evitar quitar un bloqueo a mano cuando ya se borraron datos.

El servicio elimina la cuenta de acceso, la suscripción, el archivo, la solicitud, la tienda, el comercio y sus subcolecciones de FeriaApp, y las copias bajo el prefijo del UID en R2. Conserva una marca técnica por UID sin correo para impedir que una sesión anterior recree la cuenta. Los originales de Drive y las copias locales quedan fuera del alcance del servicio.
