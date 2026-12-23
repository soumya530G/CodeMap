const express = require('express');

const app = express();
const apiRouter = express.Router();

function login(req, res) {
  res.send('ok');
}
function listItems(req, res) {
  res.json([]);
}

app.post('/auth/login', login);
apiRouter.get('/items', listItems);
apiRouter.get('/inline', (req, res) => res.json({}));
app.use('/api', apiRouter);
