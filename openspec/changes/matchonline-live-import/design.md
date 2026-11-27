## Context

matchOnline es una extensión Firefox Manifest V2 y su destino de ejecución es Firefox Nightly en Android. `src/content/data.js` conecta con el stream SSE, muestra el marcador/jugadores y permite configurar la frecuencia de actualización. La importación se configura ahora dentro de la propia página del partido, encima del marcador inyectado; no debe depender del popup.

La API del proyecto Scraper conserva `POST /api/federation/import` para la extensión original y ofrece `POST /api/federation/live-import` para MatchOnline. Ambos flujos aceptan snapshots federativos similares, pero la importación directa requiere `liveMatchId` y reemplaza atómicamente el snapshot del mismo partido. MatchOnline debe enviar su payload únicamente al endpoint live.

## Goals / Non-Goals

**Goals:**
- Permitir iniciar y cancelar manualmente la importación desde Firefox Nightly en Android, con controles y formulario utilizables en una pantalla táctil e integrados encima del marcador.
- Bloquear metadatos y frecuencia mientras la importación esté activa; volver a habilitarlos al cancelar.
- Permitir importaciones simultáneas desde distintas pestañas, con el estado asociado a la combinación de pestaña e ID directo.
- Aprovechar los eventos SSE que la página ya recibe, evitando una segunda conexión y las reconexiones periódicas.
- Detener automáticamente el envío cuando la pestaña abandone la URL directa.
- Mantener sin cambios la actualización visual del marcador y los jugadores.

**Non-Goals:**
- Cambiar la API o base de datos de Scraper desde este repositorio; su contrato y migración son parte del cambio coordinado en `../Scraper/openspec/changes/import-live-direct-matches`.
- Cambiar el proceso de importación final o la aplicación Stats.
- Crear una segunda captura de red independiente si el stream actual ya aporta los datos requeridos; la estructura real del payload se debe verificar antes de elegir un adaptador.

## Decisions

1. **Integrar el formulario en la página del partido.** El content script crea un panel móvil independiente inmediatamente antes del contenedor del marcador, para que las actualizaciones del marcador no borren el formulario. Carga catálogos mediante el background, restaura la configuración de esa pestaña y admite `/directe/<id>` y `/estadistica/directe/<id>`. Al iniciar, deshabilita todos los campos; al cancelar, detiene nuevos envíos y vuelve a habilitarlos.

2. **Seguir el transporte real de la página.** Cargar `page-hook.js` como content script `MAIN` en `document_start`. Observar XHR candidatos por la cabecera `Accept: text/event-stream` o por el nombre del evento del partido en la URL; observar fetch cuando la respuesta tenga tipo `text/event-stream`. En ambos casos, parsear incrementalmente y reenviar solo el evento `fcbq-<id>` sin consumir ni alterar el flujo que usa la página. Mantener la observación de `EventSource.prototype.addEventListener` para clientes nativos. No depender de un único host o ruta para reconocer el SSE. Extraer marcadores de formatos anidados/codificados, pares de puntuación y datos por periodo aunque el evento no incluya la lista completa de equipos; si no se reconoce el formato, registrar solo claves, tipos y tamaños, nunca valores del payload. Capturar además las XHR/fetch nativas que proporcionan snapshots completos; registrar fuente y tiempos. Observar el marcador visible también en documentos de marcos accesibles del mismo origen. Los snapshots completos se envían a `/api/federation/live-import`; un evento parcial o un cambio DOM con contexto verificado de los dos equipos actualiza `/api/federation/live-score`, que modifica únicamente la puntuación del partido existente. Un snapshot completo previamente capturado puede iniciar la importación aunque su solicitud preceda al último SSE, pero su marcador se actualiza al valor observado para evitar regresiones; después se procesan los cambios SSE encolados. Si un evento SSE incluye estadísticas y jugadas completas, se puede enviar además como snapshot. Nunca convertir actualizaciones parciales en snapshots artificiales. La extensión no abre una segunda conexión SSE ni una petición duplicada, y mantiene intactos el flujo y los listeners originales de la página.

3. **Usar el background para vigilar la navegación y serializar envíos.** Añadir un script de background persistente compatible con Manifest V2 que observe cambios de URL de cada pestaña, desactive solo la sesión asociada a la pestaña que abandona la ruta de directo y procese en orden las colas. Cada sesión se identifica por `tabId` e ID directo; los envíos del mismo ID directo se serializan entre pestañas para evitar escrituras concurrentes del mismo partido. La solicitud en curso puede terminar tras cancelar o navegar, pero se descartan los snapshots pendientes de esa sesión.

4. **Hacer el formulario accesible y usable en móvil.** Renderizarlo sobre el marcador en el documento de directo con viewport adaptable, controles táctiles y contenido que no dependa de hover ni de una ventana ancha. Confirmar en el dispositivo que la inserción no interfiere con el marcador ni con el scroll de la página.

5. **Eliminar el intervalo de reconexión configurable.** El ritmo lo determina el stream SSE que ya usa la página; abrir un stream duplicado o reiniciarlo cada cierto tiempo añade conexiones y puede provocar errores CORS sin mejorar la frescura de los datos. Los snapshots se disparan por cambios SSE, se deduplican por contenido y se serializan en el background. Los valores `intervalSeconds` guardados por versiones anteriores se ignoran.

6. **Exponer una vista compacta activa y los fallos.** Al iniciar, ocultar los campos editables y mostrar dos líneas de metadatos, el estado, los últimos cuatro eventos de actividad y el botón para cancelar. Al cancelar, restaurar el formulario con sus valores. Conservar el último resultado correcto; fallos de catálogo, captura, validación o API se mostrarán explícitamente y el marcador seguirá actualizándose.
7. **Diagnosticar respuestas de API no JSON.** Leer el cuerpo de respuesta una sola vez; si no es JSON, mostrar el estado HTTP y el tipo de contenido en el error del envío en lugar de propagar un `JSON.parse` opaco. No incluir el cuerpo arbitrario devuelto por el servidor en el registro.
8. **Mantener coherentes las estadísticas de jugadores entre fuentes.** Aplicar el mismo adaptador de jugador a SSE y snapshots completos; priorizar `accumulated.pts` y `accumulated.fc` y mantener compatibilidad con los formatos alternativos de puntos/faltas.
9. **Diagnosticar estadísticas sin exponer datos personales.** Registrar únicamente conteos de jugadores y registros numéricos al capturar un snapshot, y devolver desde la API conteos posteriores a la normalización y de filas enviadas a la RPC. Mostrar ambos grupos en el historial de actividad para separar fallos de captura, mapeo y persistencia sin revelar nombres ni valores individuales.
10. **Inspeccionar esquemas de boxscore no reconocidos de forma segura.** Si no hay estadísticas numéricas, registrar solo los nombres de campos y sus tipos en una muestra acotada del boxscore; no registrar valores ni nombres de jugadores.

## Risks / Trade-offs

- [La página puede cambiar la ruta o la forma de `/streaming/match-id/<id>`] → Validar las respuestas completas antes de encolar y mostrar explícitamente errores de captura o estructura.
- [El sitio crea o reemplaza su EventSource antes de que un hook dinámico se cargue] → Registrar el hook como content script `MAIN` en `document_start` y observar `addEventListener` del prototipo.
- [La página puede cambiar la forma del SSE o el evento personalizado] → Validar en Firefox Nightly que el marcador de la extensión refleja cada evento de la página y reportar errores del hook.
- [La página puede redirigir antes de completar una importación] → Cortar nuevos envíos al cambiar la URL, esperar la solicitud ya iniciada y reflejar su resultado/error.
- [Las APIs de extensión o la inserción del formulario pueden diferir en Firefox Nightly Android] → Probar instalación, controles integrados, storage y monitor de navegación en el dispositivo objetivo; no dar por válida una comprobación solo en escritorio.
- [El formulario puede resultar incómodo en una pantalla pequeña] → Usar diseño adaptable y probar selección de catálogos, jornada, intervalo e inicio/parada mediante interacción táctil.

## Migration Plan

1. Verificar soporte del manifiesto, storage y monitor de pestañas en Firefox Nightly Android.
2. Añadir el formulario móvil sobre el marcador y quitar la dependencia del popup sin retirar el render actual.
3. Añadir estado por pestaña/partido y controles táctiles para iniciar/cancelar la importación.
4. Enviar snapshots al endpoint cuando la API coordinada esté desplegada.
5. Probar en Firefox Nightly Android en URLs de directo y redirección; si se revierte, quitar el formulario integrado y conservar el content script actual.

## Open Questions

- Verificar si el JSON SSE de directo incluye la información de estadísticas y play-by-play necesaria para la API o si la página expone además los payloads completos del importador. El formato de origen define el adaptador y debe resolverse con los ejemplos adjuntos antes de implementar el envío real.
- Verificar en la versión actual de Firefox Nightly Android que el content script puede insertar y operar el formulario integrado, y que el manifiesto MV2 y las APIs requeridas están disponibles.
