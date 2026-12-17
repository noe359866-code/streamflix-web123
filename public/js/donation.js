(() => {
  const button = document.getElementById('copy-crypto-address');
  const address = document.getElementById('crypto-wallet-address');
  const status = document.getElementById('crypto-copy-status');
  if (!button || !address || !status) return;

  button.addEventListener('click', async () => {
    const value = address.textContent.trim();
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard API unavailable');
      await navigator.clipboard.writeText(value);
      status.textContent = 'Dirección copiada.';
    } catch {
      status.textContent = 'No se pudo copiar automáticamente. Selecciona la dirección y cópiala.';
    }
  });
})();
