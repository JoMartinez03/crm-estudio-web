
# CRM Estudio Web

CRM privado para dos cuentas autorizadas. Mantiene el tablero, la lista, los indicadores, seguimientos y fichas del CRM original. Cada MVP representa un negocio y su oportunidad comercial. Supabase es la fuente de los datos comerciales. El navegador conserva la sesión de Supabase Auth.

## 1. Preparar Supabase

1. Abrí **SQL Editor → New query** en tu proyecto. Pegá y ejecutá el contenido completo de [la migración SQL](supabase/migrations/202612090001_crm.sql) usando el rol `postgres`. El script aplica el esquema, las funciones, los permisos y la publicación Realtime dentro de una transacción. Ejecutalo una sola vez.
2. En **Authentication → Sign In / Providers**, mantené habilitado el proveedor **Email** y desactivá **Allow new users to sign up**. Guardá. Revisá que el registro anónimo esté desactivado.
3. Entrá en **Authentication → Users → Add user → Create new user**. Ingresá el primer correo, una contraseña inicial y marcá **Auto Confirm User**. Creá la cuenta. Repetí el procedimiento con el segundo correo. Entregá las contraseñas a cada titular por un canal privado.
4. Copiá los UUID de ambas filas en **Authentication → Users**. Volvé a **SQL Editor**, reemplazá los dos marcadores en la consulta y ejecutala como `postgres`.

   ```sql
   insert into public.crm_users (user_id)
   values ('UUID_DEL_PRIMER_USUARIO'::uuid), ('UUID_DEL_SEGUNDO_USUARIO'::uuid)
   on conflict (user_id) do nothing;

   select u.id, u.email
   from public.crm_users a join auth.users u on u.id = a.user_id
   order by u.email;
   ```

5. Comprobá que la consulta devuelva exactamente esos dos correos. Una cuenta de Auth también necesita su fila en `crm_users`. Para revocar acceso, eliminá esa fila desde SQL Editor con `delete from public.crm_users where user_id = 'UUID'::uuid;`.

## 2. Ejecutar en local

Usá Node.js 22.12+ o Node.js 24 LTS. Copiá `.env.example` a `.env.local` con `Copy-Item .env.example .env.local` en PowerShell. En el diálogo **Connect** de Supabase copiá la URL del proyecto y la clave **Publishable** que empieza con `sb_publishable_`.

```dotenv
VITE_SUPABASE_URL=https://TU-PROYECTO.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
```

Vite incluye estas variables en el código entregado al navegador. Usá únicamente la clave publicable para el frontend.

```sh
npm ci
npm run dev
```

Abrí la URL que imprime Vite e ingresá con una cuenta autorizada.

## 3. Importar la copia original

1. Conservá la copia descargada con **Copia JSON** en la versión anterior. Si los datos solo están en el navegador, abrí la ubicación original con el mismo navegador y perfil. En la consola ejecutá esta lectura y descarga local para recuperar la copia persistida.

   ```js
   {
     const backup = localStorage.getItem('estudio-web-crm-v1');
     if (!backup) throw new Error('No hay una copia guardada en este origen y perfil.');
     const url = URL.createObjectURL(new Blob([backup], { type: 'application/json' }));
     const link = document.createElement('a');
     link.href = url;
     link.download = 'CRM_original.backup.json';
     link.click();
     setTimeout(() => URL.revokeObjectURL(url), 1000);
   }
   ```

2. Antes de crear el primer cliente nuevo, ingresá al CRM y elegí **Preparar importación**. Seleccioná el JSON. El navegador valida su estructura y descarga `CRM_importacion.sql`. El archivo generado contiene datos comerciales. Mantenelo fuera del repositorio.
3. Revisá el archivo y ejecutá su contenido completo en **SQL Editor** como `postgres`. La función acepta una sola importación en una base sin actividad previa. Devuelve la cantidad de filas importadas. Cualquier error revierte toda la operación. Se conservan los MVP, el historial de estados y el siguiente número de la copia, con piso en el mayor MVP más uno.
4. Recargá y compará la cantidad de fichas, los totales y algunos historiales con el CRM anterior. Conservá el respaldo original.

La importación registra el momento de migración. Las copias antiguas no registraban el autor ni la fecha de creación de cada ficha. El JSON del CRM conserva el formato v1 para datos e historial de estados. El historial de modificaciones posterior a la migración queda en `crm_changes` y forma parte del respaldo de la base. El CSV sirve para consulta.

## 4. Desplegar cuando esté autorizado

En **Cloudflare → Workers & Pages**, creá un proyecto **Pages** conectado al repositorio. Seleccioná la rama de producción e indicá como raíz la carpeta que contiene `package.json`. Usá `npm run build` como comando y `dist` como directorio de salida. Configurá las dos variables `VITE_SUPABASE_*` en el entorno de producción y seleccioná Node 22 o 24 con `NODE_VERSION`. Las variables se aplican al compilar. Volvé a compilar después de cambiarlas.

Para una carga manual, compilá con `npm run build` y subí el contenido de `dist` mediante **Direct Upload** de Pages. Ambos métodos publican archivos estáticos. La autorización de los datos se aplica en PostgreSQL y Supabase Auth.

## 5. Verificación

```sh
npm test
npx playwright install chromium
npm run test:browser
npm run build
```

`npm test` ejecuta las migraciones y las funciones sobre PostgreSQL local embebido (PGlite), con roles y un esquema Auth de prueba. Usa identidades sintéticas. Prueba asignación desde dos identidades, versiones obsoletas, auditoría, eliminación, permisos e importaciones atómicas. PGlite serializa las transacciones dentro de una instancia. La prueba de navegador usa dos contextos Chromium y respuestas Auth, API y Realtime simuladas.

Después de configurar Supabase, abrí dos dispositivos o perfiles con las dos cuentas. Tras realizar la importación inicial, creá una ficha temporal desde cada dispositivo al mismo tiempo y verificá que los MVP sean distintos. Abrí la misma ficha en ambos, guardá desde uno y comprobá que el otro recibe el cambio y que, al intentar guardar su ficha abierta, ve un conflicto y conserva su borrador. Mové una ficha en el tablero y verificá los indicadores en el otro dispositivo. Desconectá y reconectá uno de ellos, recargá y verificá que conserva el estado confirmado. Probá el cierre de sesión y el rechazo de una cuenta sin autorización. Eliminá las fichas de prueba desde el CRM.

El CRM muestra el estado de Realtime y reconsulta al reconectar, recuperar foco y periódicamente cada 20 segundos. Las fichas eliminadas salen del tablero y la lista. El registro y su auditoría quedan en la base para conservar su trazabilidad.
