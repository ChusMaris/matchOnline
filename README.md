# matchOnline

Extensión Firefox para mostrar el marcador de Basquet Catala e importar partidos mientras la URL de directo sigue disponible.

La captura del stream en el contexto de la página requiere Firefox 128 o posterior; está destinada a Firefox Nightly para Android.

## Importar desde Firefox Nightly para Android

1. Abre una página `https://www.basquetcatala.cat/directe/<id>` o `https://www.basquetcatala.cat/estadistica/directe/<id>` y deja que cargue el partido.
2. Encima del marcador y las estadísticas aparecerá el formulario **Importar partido en directo**.
3. Rellena temporada, categoría, competición y jornada. Las sugerencias de catálogo se cargan desde la API y puedes escribir un valor si no aparece.
4. Pulsa **Iniciar importación**. El formulario se reduce a un resumen de dos líneas con el estado, el historial completo de actividad (desplazable) y el botón **Cancelar importación**. Si estás leyendo entradas antiguas, las nuevas trazas no mueven tu posición; al estar al final, el registro sigue automáticamente la actividad nueva.
5. Pulsa **Cancelar importación** para detener los envíos y volver a ver el formulario completo con los valores anteriores para editarlos. También se detiene automáticamente si esa pestaña sale de la URL directa.

La configuración y el estado son independientes por pestaña, por lo que se pueden importar partidos desde varias pestañas a la vez. Si dos pestañas muestran el mismo partido, sus envíos se procesan en serie para evitar escrituras concurrentes.

La extensión observa eventos SSE del partido, incluidos los de `EventSourcePolyfill` sobre XHR o fetch, identificando el transporte por `Accept: text/event-stream`, el tipo de contenido SSE y el evento `fcbq-<id>`, no solo por una URL fija. También observa el marcador oficial en el documento y en marcos de la misma página accesibles desde el origen. Si el marcador visible aparece junto a los nombres de ambos equipos, ese cambio verificado se envía a `/api/federation/live-score`; los candidatos sin ese contexto no actualizan la API. El detector DOM permite actualizar el marcador mostrado aunque SSE no se capture. Snapshots completos con una puntuación inferior al último marcador SSE/DOM verificado conservan ese marcador tanto en pantalla como en el envío completo, para que una respuesta atrasada no lo revierta. La extensión captura además la XHR/fetch nativa que la web usa para refrescar el partido. No lanza una segunda conexión SSE ni una segunda petición a `/streaming/match-id/<id>`. Al recibir la respuesta completa de la petición nativa (estadísticas y jugadas), encola el snapshot a `https://scrapertosupabase.onrender.com/api/federation/live-import`. Un evento SSE que incluya ambos payloads completos se envía como snapshot completo; nunca se fabrican estadísticas parciales. La actividad registra con milisegundos la fuente observada, el cambio original, el render del marcador y los POST a la API. La consola agrupa estas trazas bajo `[MATCHONLINE_SYNC]`. La ruta live import es exclusiva de MatchOnline; la extensión original de Scraper conserva `/api/federation/import`. Se conserva el último resultado correcto y se muestran errores de captura o API en el formulario integrado.

El marcador SSE se extrae también de eventos con datos anidados o codificados, pares de puntuación y puntuaciones por periodo, aunque no incluyan el array completo de equipos. Si no se reconoce un formato, el registro de actividad muestra únicamente la forma (claves y tipos) del payload para orientar el diagnóstico, sin guardar sus valores.

La cuadrícula de jugadores lee nombre, dorsal, puntos y faltas tanto de las estadísticas acumuladas (`accumulated.pts`/`accumulated.fc`) como de los campos alternativos enviados por SSE.

El roster se combina entre todos los periodos del boxscore y los jugadores identificados en el play-by-play, y no se reduce cuando una actualización SSE solo incluye una lista parcial. En el play-by-play federativo, `F1` (`524/96`) es un tiro libre fallado, no una falta personal. Las faltas personales se cuentan con `P`, `P1` y `P2` (`531/159`, `531/160` y `531/161`), deduplicadas por UUID de evento. Los diagnósticos distinguen las fuentes mediante conteos agregados, sin nombres ni valores individuales.

Durante una importación, el historial muestra conteos sin datos personales del boxscore capturado y de la respuesta de la API. Permiten distinguir si faltan jugadores en el payload, en la normalización o en las filas enviadas a la persistencia.

Al iniciar la importación, si el último snapshot completo de la página se capturó antes del SSE más reciente, se puede usar para crear la importación inicial: su marcador se corrige con el más reciente antes de enviarlo. Así los cambios SSE encolados pueden guardarse después mediante `/api/federation/live-score`, que requiere que el partido ya exista. Si la API devuelve una respuesta no JSON, el error muestra el estado HTTP y el tipo de contenido para distinguir una ruta no desplegada de un fallo de red.

Antes de habilitar esta versión con importación en directo, aplica en orden las migraciones `20261109_replace_live_match_snapshot.sql`, `20261114_fix_live_match_snapshot_rls.sql`, `20261115_restrict_live_match_snapshot_rpc.sql`, `20261127_preserve_live_player_statistics.sql`, `20261128_store_live_player_plus_minus.sql` y `20261129_prevent_live_score_regressions.sql` del proyecto Scraper. Configura `SUPABASE_SERVICE_ROLE_KEY` como secreto del servicio de API y despliega la API con `/api/federation/live-import` y `/api/federation/live-score`. Si la API descarta un snapshot o marcador antiguo, MatchOnline lo registra y mantiene activa la importación. La clave service-role solo debe estar en el servidor, nunca en la extensión.

El formulario está diseñado para controles táctiles; la instalación, interacción con el formulario y navegación deben validarse en Firefox Nightly para Android en un dispositivo real. La verificación física está pendiente.