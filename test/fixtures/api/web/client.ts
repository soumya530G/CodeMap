import axios from 'axios';
const id = 5;
export async function load() {
  await fetch('/api/users');
  await fetch(`/api/users/${id}`);
  await fetch('/api/login', { method: 'POST', body: '{}' });
  await axios.delete('/api/users/' + id);
  await axios.get('https://api.github.com/repos/x/y');
  await fetch('/api/missing');
}
const m = new Map(); m.get('key');
