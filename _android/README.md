# FeriaApp Beta para Android

El paquete `io.github.feriaapp9.feriaapp.beta` abre [el sistema de ventas](https://feriaapp9.github.io/feriaapp/cloud.html) con Android Browser Helper. Cualquier cambio publicado en la web llega también a la app. El APK de prueba se distribuye por separado. La web sigue disponible en [GitHub Pages](https://feriaapp9.github.io/feriaapp/) y se puede [instalar desde el navegador](https://feriaapp9.github.io/feriaapp/instalar.html).

## Probar en un celular

1. Usá un dispositivo Android con Chrome actualizado y conexión a internet. El instalador admite Android 7 en adelante. El sitio requiere un navegador moderno.
2. Abrí el APK que recibiste del responsable de FeriaApp e instalá **FeriaApp Beta**. Revisá el origen y la firma antes de instalar. Si el teléfono bloquea el archivo, mantené las protecciones y usá la versión web.
3. Abrí el ícono del toldito. La beta usa el sitio real y puede compartir la sesión del navegador. Verificá la cuenta antes de hacer cambios. Para probar ventas, usá un comercio de prueba.
4. Probá el ingreso, una foto desde Drive, una venta rápida y la consulta de Historial. Comprobá que abrir y cerrar la app conserve el estado esperado.
5. Para probar sin señal, en un equipo de confianza activá **Ventas sin conexión** dentro del sistema mientras tengas internet. Dejá que termine la preparación. Hacé una venta de prueba sin red, reconectate y comprobá que se sincronice una sola vez. Revisá cualquier pendiente antes de cambiar de navegador, borrar datos o cerrar sesión.

El APK no contiene cuentas, fotos ni una base de datos adicional. Se mantienen los permisos de cada cuenta y las reglas del servicio. Los enlaces de las tiendas y los puestos se siguen abriendo como antes.

## Verificación del sitio

La app declara el origen HTTPS de FeriaApp para usar una Trusted Web Activity. Hasta que se verifique la asociación, el navegador puede mostrar su barra de direcciones. Ver la [guía de Chrome](https://developer.chrome.com/docs/android/trusted-web-activity/quick-start).

El archivo de ejemplo [assetlinks.json](dominio/.well-known/assetlinks.json) incluye la huella pública de la firma de la beta. La carpeta de este proyecto queda fuera de la publicación normal de Jekyll. Para habilitar la asociación, el administrador del dominio debe revisar y publicar la entrada en la **raíz del origen**.

- La dirección exacta es `https://feriaapp9.github.io/.well-known/assetlinks.json`. Un archivo bajo `/feriaapp/` no sirve para esa verificación.
- En GitHub Pages, preparar el sitio de usuario `FeriaApp9/feriaapp9.github.io` si se decide usar este dominio. Si existen otras asociaciones, combinar las entradas y conservar las demás. Asegurar que el publicador incluya `.well-known` (por ejemplo con `include: [".well-known"]` en la configuración de Jekyll).
- Verificar que la URL devuelva HTTP 200, JSON y ninguna redirección. Comprobar en un teléfono que la barra desaparezca tras la validación. Esto aplica a todo el origen y solo debe habilitarse para firmas confiables.
- Para Google Play, definir el identificador definitivo y agregar la huella del certificado de firma de la aplicación que distribuye Play. Retirar la asociación beta al finalizar las pruebas si ya no se usa.

## Compilar y verificar

Desde esta carpeta, con JDK 17 o 21, Android SDK 36 y las herramientas de compilación del SDK disponibles en el PATH, ejecutar

```sh
./gradlew :app:lintRelease :app:assembleRelease
```

El archivo sin firmar queda en `app/build/outputs/apk/release/app-release-unsigned.apk`. Para una actualización, incrementar `versionCode` y ajustar `versionName` en `app/build.gradle`. Firmar con la misma clave de la beta y mantener el identificador. Guardar las credenciales fuera del repositorio. El comando solicita la contraseña en forma interactiva.

```sh
apksigner sign --ks /ruta/privada/feriaapp-beta.p12 --ks-key-alias feriaapp-beta \
  --out FeriaApp-Beta.apk app/build/outputs/apk/release/app-release-unsigned.apk
./verificar.sh FeriaApp-Beta.apk
```

El script usa Python 3 y las herramientas del SDK para comprobar la firma, la alineación, la coincidencia del paquete y la huella con el JSON local, la actividad de inicio y la URL de ventas. La verificación remota del dominio es independiente. Nunca publicar la clave privada, el archivo de contraseña o la sesión de un dispositivo de prueba.
