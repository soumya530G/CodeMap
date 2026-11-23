const express = require('express');
const app = express();
const router = express.Router();

function listUsers(req, res) { res.json([]); }
const getUser = (req, res) => res.json({});

app.get('/api/users', listUsers);
router.get('/api/users/:id', getUser);
app.post('/api/login', (req, res) => res.send('ok'));
app.delete('/api/users/:id', auth, getUser);
