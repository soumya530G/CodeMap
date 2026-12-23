import axios from 'axios';

// a client called "authApi" (not a name CodeMap knows), and one made by axios.create under a plain name
const authApi = axios.create({ baseURL: '/' });
const backend = axios.create();

export const login = (payload: { email: string }) => authApi.post('/auth/login', payload);
export const profile = (body: object) => backend.put('/auth/profile', body);
export const note = () => {
  const form = { text: 'hi' };
  return gateway.post('/auth/note', form);
};
export const literal = () => gateway.post('/auth/literal', { a: 1 });
declare const gateway: { post: (url: string, data: unknown) => Promise<unknown> };
