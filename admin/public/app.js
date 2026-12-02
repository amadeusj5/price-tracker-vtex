const who = document.getElementById('who');
const response = await fetch('/api/me');
if (response.ok) {
  const { email } = await response.json();
  who.textContent = email;
}
