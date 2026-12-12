# FeriaApp — hoja de ruta

## Planes comerciales (acuerdo del 9/12/2026)
- Básico: hasta 100 productos, una foto por producto; gestión y tienda online.
- Emprendedor: hasta 200 productos, gestión y tienda online, creación de usuarios empleados y permisos.
- Profesional: más de 500 productos (1.000 como tope propuesto, no definitivo), funciones de Emprendedor y diferencial adicional por recuperar/definir. Costos de fabricación por materiales es una posibilidad, no un acuerdo confirmado.
- Al bajar de plan, conservar datos y permitir ventas y edición; impedir altas por encima del cupo. Aplicar límites del lado servidor cuando se implementen. No modificar clientes actuales sin migración.
- La pantalla de contratación muestra los tres precios mensuales. Quedan pendientes la asignación de planes, el control por plan y los permisos de empleados.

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
