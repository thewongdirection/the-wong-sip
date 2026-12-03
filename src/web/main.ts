import { checkConnection } from './connection';

const button = document.querySelector<HTMLButtonElement>('#check');
const status = document.querySelector<HTMLParagraphElement>('#status');

if (button && status) {
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Checking…';
    const result = await checkConnection();
    // The token itself is never shown or stored.
    status.textContent = result.message;
    status.className = result.ok ? 'ok' : 'error';
    button.disabled = false;
  });
}
