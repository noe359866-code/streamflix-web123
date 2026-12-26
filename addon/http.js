// Fachada de compatibilidad para el motor interno y sus pruebas.
// El servidor público importa `web-http.js`, nunca este router histórico.
export { acceptsGzip, sendJsonPayload } from './http-payload.js';
export * from './http-shared.js';
export { handleApiRequest } from './legacy-http.js';
