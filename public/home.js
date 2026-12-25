document.querySelector('#code-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = new FormData(event.target).get('code').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code) location.href = `/transfer#${code}`;
});
