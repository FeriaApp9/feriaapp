#!/usr/bin/env bash
# Configuración inicial para el titular del proyecto en Google Cloud Shell.
# No obtiene datos del comercio, no llama a /baja ni modifica usuarios de la app.
set +x
set -euo pipefail
umask 077
readonly project="feriapp-35fc3"
readonly role="feriaappBajas"
readonly service="feriaapp-cuentas"
readonly account="$service@$project.iam.gserviceaccount.com"
readonly description="Solo para el servicio de bajas de FeriaApp"
readonly permissions="datastore.entities.get,datastore.entities.list,datastore.entities.create,datastore.entities.update,datastore.entities.delete,firebaseauth.users.get,firebaseauth.users.delete"

stop_setup() { printf '%s\n' "$1" >&2; exit 1; }
for dep in gcloud cloudshell python3; do
  command -v "$dep" >/dev/null || stop_setup "Abrí la terminal de Google Cloud Shell antes de continuar."
done
# Evitar registros de solicitudes con material sensible.
export CLOUDSDK_CORE_LOG_HTTP=false
google_iam() { gcloud --project="$project" iam "$@"; }

printf '%s\n' "FeriaApp • Configuración de bajas en $project" \
  "Se crearán una cuenta técnica y un rol limitado a los siete permisos de Firestore y Authentication." \
  "La clave privada se destina únicamente al secreto FIREBASE_SERVICE_ACCOUNT del Worker $service." \
  "No se borrarán usuarios ni fotos. No compartas la clave, tampoco por chat."
read -r -p "Escribí FERIA para continuar o pulsá Enter para salir. " approval
[[ "$approval" == FERIA ]] || exit 0
[[ "$(gcloud projects describe "$project" --format='value(projectId)')" == "$project" ]] || stop_setup "Revisá el proyecto y tu acceso en Google."
directory="$(mktemp -d "$HOME/feriaapp-bajas.XXXXXXXX")"
key="$directory/feriaapp-bajas.json"

if ! google_iam roles describe "$role" --format=json >"$directory/role" 2>/dev/null; then
  google_iam roles create "$role" --title="FeriaApp bajas" --description="$description" \
    --stage=GA --permissions="$permissions" --format=none
  google_iam roles describe "$role" --format=json >"$directory/role"
fi
python3 - "$directory/role" "$permissions" "$description" <<'PY'
import json,sys
role=json.load(open(sys.argv[1]))
if role.get("deleted") or role.get("stage")!="GA" or role.get("description")!=sys.argv[3] or set(role.get("includedPermissions", []))!=set(sys.argv[2].split(",")):
    sys.exit("El rol existente no coincide con los permisos de FeriaApp. No se asignó.")
PY

if ! google_iam service-accounts describe "$account" --format=json >"$directory/account" 2>/dev/null; then
  google_iam service-accounts create "$service" --display-name="FeriaApp bajas" --description="$description" --format=none
  google_iam service-accounts describe "$account" --format=json >"$directory/account"
fi
python3 - "$directory/account" "$account" "$description" <<'PY'
import json,sys
account=json.load(open(sys.argv[1]))
if account.get("disabled") or account.get("email")!=sys.argv[2] or account.get("description")!=sys.argv[3]:
    sys.exit("La cuenta no coincide con la configuración esperada. Se interrumpió el proceso.")
PY
# Esperar a que IAM reconozca la cuenta nueva y comprobar que no tenga claves previas.
ready=0
for delay in 0 3 6 12 20 25; do
  sleep "$delay"
  if google_iam service-accounts keys list --iam-account="$account" --managed-by=user --format='value(name)' >"$directory/keys"; then
    ready=1
    break
  fi
done
[[ "$ready" == 1 ]] || stop_setup "No se pudo verificar la cuenta. Volvé a intentar en un minuto."
[[ ! -s "$directory/keys" ]] || stop_setup "Ya existe una clave. Para evitar duplicados se canceló la generación. Revisá la descarga anterior."
# Verificar las asignaciones directas antes de entregar una clave.
check_roles() {
  gcloud projects get-iam-policy "$project" --format=json |
    python3 -c '
import json,sys
member="serviceAccount:"+sys.argv[1]
bindings=[b for b in json.load(sys.stdin)["bindings"] if member in b["members"]]
if any(b["role"]!=sys.argv[2] or "condition" in b for b in bindings):
    sys.exit("La cuenta ya tiene otras asignaciones. Se interrumpió la configuración.")
if not bindings and sys.argv[3]=="after":
    sys.exit("Todavía no se pudo confirmar el rol. Reintentá en un minuto.")' "$account" "projects/$project/roles/$role" "$1"
}
check_roles before
gcloud projects add-iam-policy-binding "$project" --member="serviceAccount:$account" \
  --role="projects/$project/roles/$role" --condition=None --format=none
check_roles after

google_iam service-accounts keys create "$key" --iam-account="$account" --key-file-type=json --format=none
chmod 600 "$key"
# Descargar únicamente al equipo del titular. El contenido no se imprime.
printf '%s\n' "Aceptá la descarga de feriaapp-bajas.json. Nunca lo subas al repositorio ni lo mandes por chat."
printf 'Si la descarga se interrumpe, repetí solo este paso\ncloudshell download %q\n' "$key"
cloudshell download "$key"
printf '%s\n' "Abrí el archivo con el Bloc de notas y copiá todo el contenido en Cloudflare." \
  "Worker feriaapp-cuentas → Settings → Variables and Secrets → Add → Secret → FIREBASE_SERVICE_ACCOUNT → Deploy." \
  "Cuando esté guardado en Cloudflare, eliminá las copias de la clave de tu equipo y de Cloud Shell."
read -r -p "Si ya guardaste el secreto, escribí GUARDADO para quitar la copia temporal de Cloud Shell. " answer
if [[ "$answer" == GUARDADO ]]; then
  rm -- "$key"
  printf '%s\n' "Copia temporal eliminada. La credencial de Google sigue vigente."
fi
