# Passly — Workers de Cloudflare y despliegue Fase 1A

Este directorio contiene el código versionado (sin secretos) de los **4 Workers** de Cloudflare que atienden `https://passly.cloud-nx.com/api/*`.

| Worker | Ruta en Cloudflare | Archivo en el repo | Variables / secretos requeridos (solo nombres) |
|---|---|---|---|
| `passly-geo` | `passly.cloud-nx.com/api/geo` | `workers/passly-geo/worker.js` | `FIREBASE_PROJECT_ID` (Variable de texto — **NUEVA**, agregar antes de desplegar), `ADMIN_UID` (opcional) |
| `passly-mail` | `passly.cloud-nx.com/api/send-mail` | `workers/passly-mail/worker.js` | `FIREBASE_PROJECT_ID` (Variable de texto), `RESEND_API_KEY` (**Secret cifrado** — rotar en Resend y cambiar de texto plano a Secret), `ADMIN_UID` (opcional) |
| `passly-push` | `passly.cloud-nx.com/api/send-push` | `workers/passly-push/worker.js` | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (Secrets), `ADMIN_UID` (opcional) |
| `passly-revoke` | `passly.cloud-nx.com/api/revoke-session` | `workers/passly-revoke/worker.js` | `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL` (**FALTA agregar**), `FIREBASE_PRIVATE_KEY` (**FALTA agregar**), `ADMIN_UID` (opcional) |

> **Nunca pegues llaves, tokens ni valores de secretos en este archivo ni en el repositorio.** Todos los valores se cargan directamente en Cloudflare Dashboard (`Workers & Pages > <worker> > Settings > Variables and Secrets`).

## Nota honesta sobre el límite de peticiones (rate limit)

Los 4 Workers incluyen un límite de peticiones por IP y por usuario (`uid`), implementado **en memoria dentro de cada instancia (isolate)** del Worker porque actualmente no tienen KV, Durable Objects ni Rate Limiting de Cloudflare enlazados.

- **Qué sí hace:** frena ráfagas o bucles de un mismo cliente o IP que peguen a la misma instancia de Cloudflare.
- **Qué NO garantiza:** no es un límite global perfecto. Cloudflare puede repartir peticiones entre varias instancias o reiniciar una instancia fría, reseteando su contador en memoria. Si en el futuro se requiere un límite global estricto, conviene activar Cloudflare WAF Rate Limiting rules en el dominio o enlazar un Durable Object / KV.

## Orden exacto y seguro de despliegue (cuando lo apruebes)

El orden importa porque el frontend nuevo empieza a mandar `Authorization: Bearer <token>` a `/api/geo`, manda `eventType` + `refId` a `/api/send-push` y `/api/send-mail`, genera códigos fuertes `PASS-XXXX-XXXX-XXXX` y activa el portal con `inviteCode` en lote atómico.

### Paso 0 — Respaldo previo (obligatorio)
1. Respalda Firestore de `pay-e73e8` en privado (exportación/captura de `admin/datos`, `portal`, `invites`, `catalog`, `requests`, `subscription_requests`, `notices`).
2. Guarda una copia local del contenido actual de las reglas de Firestore (`28 nov 2026`) y de los 4 Workers en Cloudflare antes de reemplazarlos.

### Paso 1 — Variables y secretos en Cloudflare (sin cambiar código todavía)
1. En `passly-geo`: agrega la variable `FIREBASE_PROJECT_ID` = `pay-e73e8`.
2. En `passly-mail`: genera una nueva API key en Resend, elimina la variable de texto plano `RESEND_API_KEY`, créala de nuevo como **Secret (cifrado)** con la nueva llave y revoca la llave anterior en Resend.
3. En `passly-revoke`: agrega como **Secrets (cifrados)** `FIREBASE_CLIENT_EMAIL` y `FIREBASE_PRIVATE_KEY` (misma cuenta de servicio que usa `passly-push`).
4. **Verificación del paso 1:** la app actual en producción sigue funcionando sin interrupción (el correo de prueba o estado de cuenta sigue enviando con la nueva llave de Resend).

### Paso 2 — Publicar Frontend (merge del PR a `main` → GitHub Pages)
1. Antes de mergear, confirma que la versión en `assets/js/05-correos.js` (`PASSLY_VERSION = '15.6.0'`) y la etiqueta de caché en `index.html` y `sw.js` correspondan a la fecha real de publicación.
2. Haz merge a `main` y espera a que GitHub Pages publique `https://passly.cloud-nx.com`.
3. Recarga la app (y confirma en Acerca de que dice `15.6.0`).
4. **Compatibilidad durante la ventana de transición:**
   - `/api/geo` viejo ignora la cabecera `Authorization` en mismo origen y responde `200`.
   - `/api/send-mail` viejo ignora `eventType` y responde `200`.
   - El botón del cliente «Enviarme la invitación por correo» ya aparece deshabilitado con aviso claro.
   - Los códigos nuevos salen en formato `PASS-XXXX-XXXX-XXXX`.

### Paso 3 — Desplegar los 4 Workers en Cloudflare
Pega y despliega cada archivo en su Worker correspondiente (en este orden):
1. `workers/passly-revoke/worker.js` → `passly-revoke`
2. `workers/passly-geo/worker.js` → `passly-geo`
3. `workers/passly-push/worker.js` → `passly-push`
4. `workers/passly-mail/worker.js` → `passly-mail`

**Verificación del paso 3:**
- Petición sin token a `/api/geo`, `/api/send-mail`, `/api/send-push` y `/api/revoke-session` devuelve `401`.
- Iniciar sesión como admin registra ubicación en `/logins` (prueba de `/api/geo` con token).
- Enviar un aviso de prueba al propio dispositivo (o revisar logs del Worker) funciona sin error `500`.

### Paso 4 — Publicar `firestore.rules` en Firebase Console
1. Abre `firestore.rules` de este repositorio.
2. Sustituye **una sola vez** el texto `REEMPLAZAR_CON_ADMIN_UID` (en `function isAdmin()`) por el UID real del administrador (el mismo valor de `ADMIN_UID` en `assets/js/01-core.js`).
   - *Nota:* Firestore Rules no admite variables de entorno. Si se publica sin sustituir el marcador, falla cerrado (nadie queda como admin).
3. Pega las reglas en **Firebase Console > Firestore Database > Reglas** y publica.
4. **Verificación del paso 4:**
   - Sin sesión, leer `portal/{uid}` o `catalog/public` devuelve permiso denegado.
   - El admin entra normalmente, ve `admin/datos`, `audit_logs`, `logins`, `requests`, `notices`.
   - Con un cliente de prueba falso (o cuenta de prueba), solo puede ver su propio portal, actualizar su teléfono, marcar avisos como leídos y crear solicitudes válidas.

## Rollback exacto (si algo falla en cualquier paso)

- **Si falla Paso 4 (Reglas de Firestore):** en Firebase Console > Firestore > Reglas > pestaña **Versiones**, selecciona la versión anterior (`28 nov 2026`) y pulsa **Restaurar** (toma segundos).
- **Si falla Paso 3 (algún Worker):** en Cloudflare Dashboard > `<worker>` > **Deployments**, haz **Rollback** a la versión anterior de ese Worker (o pega la copia guardada en el Paso 0).
- **Si falla Paso 2 (Frontend):** revierte el commit de merge en `main` (`git revert -m 1 <merge_sha>`) y sube la versión/etiqueta de caché para forzar al Service Worker a reemplazar la caché anterior.
- **Datos:** Fase 1A no migra ni modifica documentos existentes de clientes en Firestore.
