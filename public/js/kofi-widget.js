// Ko-fi proporciona el botón y el panel de donación, no el progreso de la meta.
// Si el recurso externo no carga, el enlace del aviso sigue disponible.
if (window.kofiWidgetOverlay && typeof window.kofiWidgetOverlay.draw === 'function') {
  window.kofiWidgetOverlay.draw('torrentpro', {
    type: 'floating-chat',
    'floating-chat.donateButton.text': 'Apoyar',
    'floating-chat.donateButton.background-color': '#5cb85c',
    'floating-chat.donateButton.text-color': '#fff',
    // Evita añadir una solicitud a Google Fonts desde el widget.
    'floating-chat.stylesheets': '[]'
  });
}
