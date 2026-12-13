# FeriaApp — hoja de ruta

## Planes comerciales en 1.8.0 beta

- Básico, $30.000 por mes, hasta 100 productos. Emprendedor, $50.000, hasta 200. Profesional, $80.000, hasta 1.000 por el límite técnico actual. La tienda pública muestra hasta 500 productos seleccionados.
- El correo de contratación sigue siendo una solicitud. Desde Administración, filtrar por comercio y elegir **Asignar plan** o **Cambiar plan**. Solo un administrador habilitado puede guardar el campo `plan` de la suscripción. Los valores aceptados son `basico`, `emprendedor` y `profesional`.
- La asignación cambia únicamente el cupo. Para registrar el pago y sumar 30 días, usar **Renovar 30 días** por separado. Las bonificaciones y los bloqueos respetan el plan elegido.
- Mientras no haya plan asignado se conserva la capacidad anterior de 1.000 productos, también durante la prueba de 30 días. Las variantes comparten el lugar del producto. La papelera cuenta para el cupo. Una reducción de cupo conserva productos, ventas y gastos y permite vender, editar y restaurar. Se bloquean las altas si se alcanzó o superó el cupo.
- Publicar primero los archivos web. Comparar las reglas de producción con `firestore.rules` antes de publicarlas por separado en Firebase. Hasta entonces la asignación se rechaza y la app sigue funcionando con las reglas anteriores. No se requiere una migración adicional para los planes. Mantener sincronizados los cupos de `planes.js`, `firestore.rules` y `presentacion.html`.
- Pendientes para Emprendedor y Profesional, empleados con permisos y puestos independientes. Para Profesional queda por definir el diferencial adicional y confirmar el cupo comercial definitivo.

## Activación de la versión 1.7 beta

1. Publicar la web primero y verificar el acceso desde el enlace habitual. Con las reglas anteriores sigue funcionando el formato original. Para próximas versiones de la web, cambiar también la versión de la caché en `sw.js`.
2. Comparar las reglas activas de Firestore con `firestore.rules` y conservar cualquier cambio independiente. Verificar la [prueba local](tests/README.md) antes de activar las reglas nuevas. GitHub Pages y Firebase se publican por separado.
3. Al publicar las reglas se habilita la migración al abrir cada cuenta activa. La aplicación copia productos, ventas y gastos por lotes. La operación final conserva el original en `businesses/{uid}/migration/v1` y cambia el esquema a 2. Una interrupción previa deja vigente el documento original. Si dos equipos coinciden se vuelve a consultar la revisión. Las pestañas con la versión vieja deben recargarse.
4. En un dispositivo propio, activar **Configuración → Ventas sin conexión** antes de salir. La opción se habilita al completar la migración. Las ventas pendientes se guardan por cuenta en el navegador. Abrir la app al recuperar señal y esperar la sincronización antes de borrar datos del navegador. Los demás cambios requieren internet.
5. Si dos equipos de la misma cuenta venden sin conexión la última unidad, Inicio muestra el faltante. Ajustar la cantidad física desde Stock. La tienda nunca publica cantidades negativas. El acceso separado para empleados sigue pendiente.

Después de la primera migración, conservar el cliente y las reglas compatibles con el esquema 2. El respaldo original sirve para comparar y recuperar el estado previo, y carece de los movimientos posteriores. El tope técnico de 1.000 productos incluye la papelera y permite conservar y editar cuentas existentes que superen esa cantidad.

## Prioridades
- 1.4 beta: comprobar publicación pública y recuperación de fotos antiguas. Usuario confirmó funcionamiento de la nueva carga privada.
- Mantener infraestructura y cuotas actuales por ahora. Limpieza de copias huérfanas y monitoreo de consumo pendientes; antes de reemplazar fotos públicas, asegurar aislamiento entre versiones y autorización explícita.
- Variantes de productos; logos y QR; gestión de pedidos; usuarios y permisos; planes y cobros.
- Completar información legal y verificar requisitos de producción antes de comercialización.
